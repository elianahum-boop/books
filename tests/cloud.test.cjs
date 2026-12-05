const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const CloudCatalog = require('../cloud-store.js');

function client(rows = []) {
    const state = { rows: structuredClone(rows), owner: true, failure: null, writes: 0 };
    return {
        state,
        rpc: async () => ({ data: state.owner, error: null }),
        from() {
            let op = 'select', payload, id, from = 0, to = Infinity, single = false;
            const query = {
                select() { return query; }, order() { return query; },
                range(a, b) { from = a; to = b; return query; },
                eq(_, value) { id = value; return query; },
                single() { single = true; return query; },
                insert(value) { op = 'insert'; payload = value; return query; },
                update(value) { op = 'update'; payload = value; return query; },
                delete() { op = 'delete'; return query; },
                upsert(value) { op = 'upsert'; payload = value; return query; },
                then(resolve, reject) {
                    return Promise.resolve().then(() => {
                        if (state.failure) return { data: null, error: state.failure };
                        let result = [];
                        if (op === 'select') result = state.rows.slice(from, to + 1);
                        else {
                            state.writes++;
                            if (op === 'insert') { state.rows.push(payload); result = [payload]; }
                            if (op === 'update') { const row = state.rows.find(b => b.id === id); if (row) { Object.assign(row, payload); result = [row]; } }
                            if (op === 'delete') { result = state.rows.filter(b => b.id === id); state.rows = state.rows.filter(b => b.id !== id); }
                            if (op === 'upsert') { for (const row of payload) { const i = state.rows.findIndex(b => b.id === row.id); if (i < 0) state.rows.push(row); else state.rows[i] = row; } result = payload; }
                        }
                        if (single && result.length !== 1) return { error: new Error('No row'), data: null };
                        return { error: null, data: structuredClone(single ? result[0] : result) };
                    }).then(resolve, reject);
                }
            };
            return query;
        }
    };
}
const book = { id: 'a', title: 'ספר', author: 'סופר', rating: null };

test('new devices read the same cloud data, including an empty catalog', async () => {
    const backend = client();
    const first = new CloudCatalog(backend), second = new CloudCatalog(backend);
    await first.authorize(); await second.authorize();
    assert.deepEqual(await first.list(), []);
    await first.add(book);
    assert.deepEqual(await second.list(), [book]);
    await second.remove('a');
    assert.deepEqual(await first.list(), []);
});
test('reads every page of a catalog larger than the API limit', async () => {
    const backend = client(Array.from({length:1203}, (_, i) => ({...book, id: String(i)})));
    const store = new CloudCatalog(backend); await store.authorize();
    assert.equal((await store.list()).length, 1203);
});
test('denies reads and writes to an unauthorized account', async () => {
    const backend = client([book]); backend.state.owner = false;
    const store = new CloudCatalog(backend);
    await assert.rejects(store.authorize());
    await assert.rejects(store.list()); await assert.rejects(store.add(book));
    assert.equal(backend.state.writes, 0);
});
test('network failures and zero-row writes never return success', async () => {
    const backend = client([book]), store = new CloudCatalog(backend); await store.authorize();
    backend.state.failure = new Error('Offline');
    await assert.rejects(store.add({...book, id:'b'}));
    await assert.rejects(store.rate('a', 5)); await assert.rejects(store.remove('a'));
    assert.deepEqual(backend.state.rows, [book]);
    backend.state.failure = null;
    await assert.rejects(store.rate('missing', 5)); await assert.rejects(store.remove('missing'));
});
test('backup import matches titles, preserves unrelated books, and ignores conflicting source IDs', async () => {
    const backend = client([book, {...book, id:'b', title:'אחר'}]);
    const store = new CloudCatalog(backend); await store.authorize();
    await store.importBooks([{...book, id:'b', rating:5}, {...book, title:'חדש'}]);
    assert.equal(backend.state.rows.length, 3);
    assert.equal(backend.state.rows.find(b => b.id === 'a').rating, 5);
    assert.equal(backend.state.rows.find(b => b.id === 'b').title, 'אחר');
    assert.notEqual(backend.state.rows.find(b => b.title === 'חדש').id, 'a');
});
test('invalid backup entries are rejected before cloud writes', async () => {
    const backend = client(), store = new CloudCatalog(backend); await store.authorize();
    for (const invalid of [null, [], [{...book, rating:6}], [{...book, title:42}], [{...book, author:' '}], [{...book, rating:2.5}]]) {
        await assert.rejects(store.importBooks(invalid));
    }
    assert.equal(backend.state.writes, 0);
});

function app() {
    const elements = new Map();
    const get = id => {
        if (!elements.has(id)) elements.set(id, { value:'', textContent:'', style:{}, disabled:false,
            classList:{ add(){}, remove(){}, toggle(){} }, setAttribute(){}, addEventListener(){} });
        return elements.get(id);
    };
    const ctx = vm.createContext({
        document: { getElementById:get, querySelector:get, querySelectorAll:() => [], addEventListener(){} },
        navigator:{onLine:true}, crypto: globalThis.crypto, console, setTimeout:() => 0, clearInterval(){},
        confirm:() => true, CloudCatalog
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8'), ctx);
    vm.runInContext(`render = () => {}; updateStats = () => {}; var notices = []; showToast = (message,type) => notices.push({message,type});`, ctx);
    ctx.get = get;
    return ctx;
}
test('failed saves keep the form and catalog unchanged; success waits for server', async () => {
    const ctx = app(); ctx.get('book-title-input').value = 'חדש'; ctx.get('book-author-input').value = 'סופר';
    vm.runInContext(`isSyncActive = true; catalog = { authorized:true, add:async () => { throw new Error('Offline'); } };`, ctx);
    await vm.runInContext('handleAddBookSubmit({preventDefault(){}})', ctx);
    assert.equal(ctx.get('book-title-input').value, 'חדש');
    assert.equal(vm.runInContext('booksState.length', ctx), 0);
    assert.equal(vm.runInContext('notices.at(-1).type', ctx), 'error');
    vm.runInContext('catalog.add = async book => book', ctx);
    await vm.runInContext('handleAddBookSubmit({preventDefault(){}})', ctx);
    assert.equal(vm.runInContext('booksState.length', ctx), 1);
    assert.equal(ctx.get('book-title-input').value, '');
});
test('failed rating and deletion preserve the displayed book', async () => {
    const ctx = app();
    vm.runInContext(`isSyncActive = true; booksState=[{id:'a',title:'ספר',author:'סופר',rating:2}]; catalog={authorized:true,rate:async()=>{throw Error('Offline')},remove:async()=>{throw Error('Offline')}};`, ctx);
    await vm.runInContext("updateBookRating('a',5)", ctx);
    await vm.runInContext("deleteBook('a','ספר')", ctx);
    assert.equal(vm.runInContext('booksState[0].rating', ctx), 2);
    assert.equal(vm.runInContext('booksState.length', ctx), 1);
});
test('offline and signed-out edits cannot reach the cloud', async () => {
    const ctx = app();
    vm.runInContext('catalog={authorized:true,add:async()=>{throw Error("must not run")}};', ctx);
    assert.equal(await vm.runInContext('mutateCloud(()=>catalog.add(),"ok")', ctx), false);
    vm.runInContext('isSyncActive=true; navigator.onLine=false;', ctx);
    assert.equal(await vm.runInContext('mutateCloud(()=>catalog.add(),"ok")', ctx), false);
});
test('app has no catalog persistence or fallback and escapes imported markup', () => {
    const source = fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
    assert.doesNotMatch(source, /localStorage|sessionStorage|INITIAL_BOOKS|saveToStorage/);
    const ctx = app();
    assert.equal(vm.runInContext(`escapeHTML('<img src=x onerror="attack()">')`, ctx), '&lt;img src=x onerror=&quot;attack()&quot;&gt;');
});
