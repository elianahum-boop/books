/* Cloud is the only source of catalog data. No browser storage or offline queue. */
(function (root) {
    'use strict';
    class CloudCatalog {
        constructor(client) {
            this.client = client;
            this.authorized = false;
        }
        async authorize() {
            this.authorized = false;
            const { data, error } = await this.client.rpc('is_catalog_owner');
            if (error) throw error;
            if (data !== true) throw new Error('אין לחשבון הזה הרשאה לקטלוג');
            this.authorized = true;
        }
        requireAccess() {
            if (!this.authorized) throw new Error('יש להתחבר לחשבון בעל הקטלוג');
        }
        static clean(book) {
            if (!book || typeof book.title !== 'string' || typeof book.author !== 'string') {
                throw new Error('לכל ספר דרושים שם וסופר');
            }
            const title = book.title.trim();
            const author = book.author.trim();
            const rating = book.rating == null ? null : book.rating;
            if (!title || !author || title.length > 500 || author.length > 300) {
                throw new Error('שם הספר או הסופר אינו תקין');
            }
            if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
                throw new Error('הדירוג חייב להיות מספר שלם בין 1 ל־5');
            }
            return { id: book.id || crypto.randomUUID(), title, author, rating };
        }
        async list() {
            this.requireAccess();
            const rows = [];
            for (let offset = 0; ; offset += 500) {
                const { data, error } = await this.client.from('books')
                    .select('id,title,author,rating').order('id').range(offset, offset + 499);
                if (error) throw error;
                rows.push(...data);
                if (data.length < 500) return rows;
            }
        }
        async add(book) {
            this.requireAccess();
            const { data, error } = await this.client.from('books')
                .insert(CloudCatalog.clean(book)).select('id,title,author,rating').single();
            if (error) throw error;
            if (!data) throw new Error('הענן לא אישר את שמירת הספר');
            return data;
        }
        async rate(id, rating) {
            this.requireAccess();
            if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
                throw new Error('דירוג לא תקין');
            }
            const { data, error } = await this.client.from('books')
                .update({ rating, updated_at: new Date().toISOString() }).eq('id', id)
                .select('id,title,author,rating').single();
            if (error) throw error;
            if (!data) throw new Error('הספר לא נמצא או שאין הרשאה לעדכן אותו');
            return data;
        }
        async remove(id) {
            this.requireAccess();
            const { data, error } = await this.client.from('books').delete().eq('id', id)
                .select('id').single();
            if (error) throw error;
            if (!data) throw new Error('הענן לא אישר את מחיקת הספר');
        }
        async importBooks(input) {
            this.requireAccess();
            if (!Array.isArray(input) || !input.length) throw new Error('קובץ הגיבוי ריק או אינו תקין');
            const clean = input.map(CloudCatalog.clean);
            const current = await this.list();
            const key = b => JSON.stringify([b.title.trim().toLowerCase(), b.author.trim().toLowerCase()]);
            const existing = new Map(current.map(b => [key(b), b]));
            const merged = new Map();
            for (const book of clean) {
                const old = existing.get(key(book));
                // Match by title/author, never trust an imported ID to identify a cloud row.
                merged.set(key(book), { ...book, id: old ? old.id : crypto.randomUUID() });
            }
            const payload = [...merged.values()];
            const { data, error } = await this.client.from('books').upsert(payload, { onConflict: 'id' }).select('id');
            if (error) throw error;
            // The bulk write is one transaction; server errors reject the entire import.
            if (!data) throw new Error('הענן לא אישר את הייבוא');
            return payload.length;
        }
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = CloudCatalog;
    else root.CloudCatalog = CloudCatalog;
})(typeof globalThis !== 'undefined' ? globalThis : this);
