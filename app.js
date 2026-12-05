// STATE MANAGEMENT
let booksState = [];
let activeView = 'authors'; // 'authors', 'alphabet', 'all-books'
let selectedRatingForNewBook = null; // null means unrated
let selectedAlphabetLetter = 'א';
let selectedAuthorDetail = null; // null means no author detail is active
let isBackupDropdownOpen = false;

// Supabase Cloud Sync State
let supabaseClient = null;
let isSyncActive = false;
let catalog = null;
let activeSession = null;
let cloudBusy = false;
let refreshPromise = null;
let sessionVersion = 0;
let loadError = '';
let refreshTimer = null;

// Hebrew letters definition
const HEBREW_LETTERS = [
    'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'כ', 
    'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ', 'ק', 'ר', 'ש', 'ת'
];

// DOM ELEMENTS
const themeToggleBtn = document.getElementById('theme-toggle-btn');
const backupBtn = document.getElementById('backup-btn');
const backupDropdown = document.getElementById('backup-dropdown');
const exportBackupBtn = document.getElementById('export-backup-btn');
const importBackupBtnTrigger = document.getElementById('import-backup-btn-trigger');
const importFileInput = document.getElementById('import-file-input');

const totalBooksStat = document.getElementById('total-books-stat');
const totalAuthorsStat = document.getElementById('total-authors-stat');
const ratedBooksStat = document.getElementById('rated-books-stat');

const addBookForm = document.getElementById('add-book-form');
const bookTitleInput = document.getElementById('book-title-input');
const bookAuthorInput = document.getElementById('book-author-input');
const autocompleteList = document.getElementById('autocomplete-list');
const selectorStars = document.querySelectorAll('.selector-star');
const ratingHelpText = document.getElementById('rating-help-text');

const searchInput = document.getElementById('search-input');
const clearSearchBtn = document.getElementById('clear-search-btn');
const sortSelect = document.getElementById('sort-select');
const sortSelectWrapper = document.getElementById('sort-select-wrapper');
const ratingFilter = document.getElementById('rating-filter');
const viewTabs = document.querySelectorAll('.tab-btn');
const viewContentContainer = document.getElementById('view-content-container');
const toast = document.getElementById('toast');

// CLOUD ACCOUNT AND STATUS
const syncSettingsBtn = document.getElementById('sync-settings-btn');
const syncBtnLabel = document.getElementById('sync-btn-label');
const syncCloudIcon = document.querySelector('.cloud-icon');
const authPanel = document.getElementById('auth-panel');
const authForm = document.getElementById('auth-form');
const authEmail = document.getElementById('auth-email');
const authStatus = document.getElementById('auth-status');
const authSubmit = document.getElementById('auth-submit');
const logoutBtn = document.getElementById('logout-btn');
const cloudStatus = document.getElementById('cloud-status');
const catalogContent = document.getElementById('catalog-content');

document.addEventListener('DOMContentLoaded', async () => {
    document.documentElement.setAttribute('data-theme', 'dark');
    setupEventListeners();
    authForm.addEventListener('submit', requestLogin);
    logoutBtn.addEventListener('click', logout);
    document.getElementById('retry-cloud-btn').addEventListener('click', refreshCatalog);
    window.addEventListener('online', refreshCatalog);
    window.addEventListener('offline', () => {
        cloudStatus.textContent = 'אין חיבור לאינטרנט. אי אפשר לשמור שינויים כעת.';
        updateEditControls();
    });
    window.addEventListener('focus', () => { if (activeSession) refreshCatalog(); });
    updateEditControls();
    try {
        if (!window.supabase || !window.BOOKS_CLOUD) throw new Error('טעינת שירות הענן נכשלה. יש לרענן את הדף.');
        supabaseClient = supabase.createClient(BOOKS_CLOUD.url, BOOKS_CLOUD.key, {
            auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
        });
        catalog = new CloudCatalog(supabaseClient);
        supabaseClient.auth.onAuthStateChange((event, session) => {
            if (event === 'TOKEN_REFRESHED') { activeSession = session; return; }
            // Run outside the auth callback to avoid waiting on the auth lock.
            setTimeout(() => applySession(session), 0);
        });
        const { data, error } = await supabaseClient.auth.getSession();
        if (error) throw error;
        await applySession(data.session);
    } catch (err) {
        authStatus.textContent = err.message || 'לא ניתן להתחבר לענן כרגע';
        cloudStatus.textContent = 'החיבור לענן אינו זמין';
    }
});

function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', current === 'light' ? 'dark' : 'light');
}

function updateEditControls() {
    const disabled = !isSyncActive || cloudBusy || navigator.onLine === false;
    document.querySelectorAll('#add-book-form input, #add-book-form button, #import-backup-btn-trigger, .delete-btn, .display-star').forEach(el => {
        el.disabled = disabled;
        el.setAttribute('aria-disabled', String(disabled));
    });
    logoutBtn.disabled = cloudBusy;
    logoutBtn.classList.toggle('hidden', !activeSession);
    exportBackupBtn.disabled = !isSyncActive || cloudBusy;
}

async function applySession(session) {
    // INITIAL_SESSION may be delivered alongside getSession().
    if (session?.user?.id === activeSession?.user?.id && (isSyncActive || refreshPromise)) return;
    sessionVersion++;
    activeSession = session;
    isSyncActive = false;
    if (catalog) catalog.authorized = false;
    booksState = [];
    selectedAuthorDetail = null;
    clearInterval(refreshTimer);
    catalogContent.classList.add('hidden');
    authPanel.classList.toggle('hidden', !!session);
    syncCloudIcon.classList.remove('connected');
    syncBtnLabel.textContent = session ? 'מתחבר לענן…' : 'התחברות';
    cloudStatus.textContent = session ? 'טוען את הקטלוג מהענן…' : 'הספרים נשמרים בענן בלבד. יש להתחבר לצפייה ולעריכה.';
    updateStats();
    updateEditControls();
    if (session) {
        await refreshCatalog();
        refreshTimer = setInterval(() => {
            if (document.visibilityState === 'visible') refreshCatalog();
        }, 30000);
    }
}

async function refreshCatalog() {
    if (!catalog || !activeSession || cloudBusy) return;
    if (refreshPromise) return refreshPromise;
    const version = sessionVersion;
    refreshPromise = (async () => {
        try {
            await catalog.authorize();
            const rows = await catalog.list();
            if (version !== sessionVersion) return;
            booksState = rows;
            isSyncActive = true;
            loadError = '';
            authPanel.classList.add('hidden');
            catalogContent.classList.remove('hidden');
            syncCloudIcon.classList.add('connected');
            syncBtnLabel.textContent = 'מחובר לענן';
            cloudStatus.textContent = 'הקטלוג נטען מהענן. כל שינוי נשמר בענן בלבד.';
            updateStats();
            render();
        } catch (err) {
            if (version !== sessionVersion) return;
            isSyncActive = false;
            catalog.authorized = false;
            loadError = err.message || 'טעינת הקטלוג נכשלה';
            cloudStatus.textContent = 'לא ניתן לטעון את הקטלוג. יש לבדוק את החיבור ולנסות שוב.';
            syncBtnLabel.textContent = 'החיבור לענן נכשל';
            syncCloudIcon.classList.remove('connected');
            if (!booksState.length) {
                authPanel.classList.remove('hidden');
                authStatus.textContent = loadError;
            }
        } finally {
            updateEditControls();
        }
    })();
    try { await refreshPromise; } finally { refreshPromise = null; }
}

async function requestLogin(e) {
    e.preventDefault();
    if (!supabaseClient) { authStatus.textContent = 'יש לרענן את הדף ולנסות שוב'; return; }
    authSubmit.disabled = true;
    authStatus.textContent = 'שולח קישור התחברות…';
    try {
        const { error } = await supabaseClient.auth.signInWithOtp({
            email: authEmail.value.trim(),
            options: { emailRedirectTo: BOOKS_CLOUD.redirectTo }
        });
        if (error) throw error;
        authStatus.textContent = 'קישור התחברות נשלח לאימייל. יש לפתוח אותו כדי להיכנס לקטלוג.';
    } catch (err) {
        authStatus.textContent = 'שליחת קישור ההתחברות נכשלה. ' + (err.message || 'יש לנסות שוב מאוחר יותר.');
    } finally { authSubmit.disabled = false; }
}

async function logout() {
    if (cloudBusy) return;
    const { error } = await supabaseClient.auth.signOut({ scope: 'local' });
    if (error) { showToast('ההתנתקות נכשלה. יש לנסות שוב.', 'error'); return; }
    await applySession(null);
    authStatus.textContent = '';
}

async function mutateCloud(action, successMessage) {
    if (cloudBusy) return false;
    if (refreshPromise) await refreshPromise;
    if (!isSyncActive || !catalog?.authorized || navigator.onLine === false) {
        showToast('אין חיבור פעיל לענן. השינוי לא נשמר.', 'error');
        return false;
    }
    cloudBusy = true;
    updateEditControls();
    cloudStatus.textContent = 'שומר בענן…';
    const version = sessionVersion;
    try {
        await action();
        if (version !== sessionVersion) return false;
        cloudStatus.textContent = 'השינוי נשמר בענן';
        showToast(successMessage, 'success');
        updateStats();
        render();
        return true;
    } catch (err) {
        cloudStatus.textContent = 'לא התקבל אישור שמירה מהענן. יש לרענן לפני ניסיון נוסף.';
        showToast(err.code === '23505' ? 'הספר כבר קיים בקטלוג' : 'לא התקבל אישור שמירה מהענן. יש לבדוק את החיבור ולנסות שוב.', 'error');
        return false;
    } finally {
        cloudBusy = false;
        updateEditControls();
    }
}

function generateId() { return crypto.randomUUID(); }

// STATS UPDATING
function updateStats() {
    const totalBooks = booksState.length;
    
    // Get unique authors
    const uniqueAuthors = new Set(booksState.map(b => b.author.trim()));
    const totalAuthors = uniqueAuthors.size;
    
    // Rated books
    const ratedBooks = booksState.filter(b => b.rating !== null && b.rating !== undefined && b.rating > 0);
    const totalRated = ratedBooks.length;
    
    // Average rating
    let avgRating = 0.0;
    if (totalRated > 0) {
        const sum = ratedBooks.reduce((acc, curr) => acc + curr.rating, 0);
        avgRating = (sum / totalRated).toFixed(1);
    }
    
    // Update DOM
    totalBooksStat.textContent = totalBooks;
    totalAuthorsStat.textContent = totalAuthors;
    ratedBooksStat.textContent = totalRated;
}

// EVENT LISTENERS SETUP
function setupEventListeners() {
    // Theme toggle
    themeToggleBtn.addEventListener('click', toggleTheme);
    
    // Backup Menu toggle
    backupBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        isBackupDropdownOpen = !isBackupDropdownOpen;
        backupDropdown.classList.toggle('hidden', !isBackupDropdownOpen);
    });
    
    document.addEventListener('click', () => {
        isBackupDropdownOpen = false;
        backupDropdown.classList.add('hidden');
    });
    
    backupDropdown.addEventListener('click', (e) => e.stopPropagation());
    
    // Backup Actions
    exportBackupBtn.addEventListener('click', exportBackup);
    importBackupBtnTrigger.addEventListener('click', () => importFileInput.click());
    importFileInput.addEventListener('change', importBackup);
    
    syncSettingsBtn.addEventListener('click', () => {
        if (activeSession) refreshCatalog();
        else { authPanel.scrollIntoView({ behavior: 'smooth' }); authEmail.focus(); }
    });

    // Star Selector in Form
    selectorStars.forEach(star => {
        star.addEventListener('click', () => {
            const rating = parseInt(star.getAttribute('data-rating'));
            setNewBookRating(rating);
        });
        
        star.addEventListener('mouseover', () => {
            const rating = parseInt(star.getAttribute('data-rating'));
            highlightSelectorStars(rating);
        });
        
        star.addEventListener('mouseleave', () => {
            highlightSelectorStars(selectedRatingForNewBook || 0);
        });
    });
    
    // Autocomplete for Author Field
    bookAuthorInput.addEventListener('input', handleAuthorAutocomplete);
    
    // Close autocomplete on clicking outside
    document.addEventListener('click', (e) => {
        if (e.target !== bookAuthorInput) {
            autocompleteList.classList.add('hidden');
        }
    });
    
    // Submit Add Book Form
    addBookForm.addEventListener('submit', handleAddBookSubmit);
    
    // Live Search
    searchInput.addEventListener('input', () => {
        clearSearchBtn.classList.toggle('hidden', !searchInput.value);
        render();
    });
    
    clearSearchBtn.addEventListener('click', () => {
        searchInput.value = '';
        clearSearchBtn.classList.add('hidden');
        render();
    });
    
    // Filters and Sorting
    sortSelect.addEventListener('change', render);
    ratingFilter.addEventListener('change', render);
    
    // View Tabs
    viewTabs.forEach(tab => {
        tab.addEventListener('click', () => {
            viewTabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            
            activeView = tab.getAttribute('data-view');
            selectedAuthorDetail = null; // Reset author detail when switching tabs
            
            // Show/Hide sort selector (only useful for All Books view)
            sortSelectWrapper.classList.toggle('hidden', activeView !== 'all-books');
            
            render();
        });
    });
    
    // Dismiss any active delete buttons on clicking outside
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.book-item') && !e.target.closest('.book-card')) {
            document.querySelectorAll('.show-delete-active').forEach(el => {
                el.classList.remove('show-delete-active');
            });
        }
    });
}

// NEW BOOK RATING SELECTOR LOGIC
function setNewBookRating(rating) {
    selectedRatingForNewBook = rating;
    highlightSelectorStars(rating);
    ratingHelpText.textContent = `נבחר דירוג של ${rating} כוכבים`;
    ratingHelpText.style.color = 'var(--star-color)';
}

function highlightSelectorStars(rating) {
    selectorStars.forEach(star => {
        const starVal = parseInt(star.getAttribute('data-rating'));
        star.classList.toggle('active', starVal <= rating);
    });
}

// AUTOCOMPLETE FOR AUTHORS
function handleAuthorAutocomplete() {
    const inputVal = bookAuthorInput.value.trim().toLowerCase();
    autocompleteList.innerHTML = '';
    
    if (!inputVal) {
        autocompleteList.classList.add('hidden');
        return;
    }
    
    // Get unique authors
    const uniqueAuthors = Array.from(new Set(booksState.map(b => b.author.trim())));
    
    // Filter matching authors
    const matches = uniqueAuthors.filter(author => 
        author.toLowerCase().includes(inputVal)
    ).slice(0, 5); // Limit to 5 options
    
    if (matches.length === 0) {
        autocompleteList.classList.add('hidden');
        return;
    }
    
    matches.forEach(match => {
        const item = document.createElement('div');
        // Highlight the matched part
        const index = match.toLowerCase().indexOf(inputVal);
        const before = match.substring(0, index);
        const matchText = match.substring(index, index + inputVal.length);
        const after = match.substring(index + inputVal.length);
        
        item.innerHTML = `${escapeHTML(before)}<strong>${escapeHTML(matchText)}</strong>${escapeHTML(after)}`;
        
        item.addEventListener('click', () => {
            bookAuthorInput.value = match;
            autocompleteList.classList.add('hidden');
        });
        
        autocompleteList.appendChild(item);
    });
    
    autocompleteList.classList.remove('hidden');
}

// CLOUD WRITES: update the UI only after the server acknowledges the change.
async function handleAddBookSubmit(e) {
    e.preventDefault();
    const book = { id: generateId(), title: bookTitleInput.value.trim(), author: bookAuthorInput.value.trim(), rating: selectedRatingForNewBook };
    if (!book.title || !book.author) return;
    const saved = await mutateCloud(async () => {
        const row = await catalog.add(book);
        booksState.push(row);
    }, 'הספר נוסף ונשמר בענן');
    if (saved) {
        bookTitleInput.value = '';
        bookAuthorInput.value = '';
        selectedRatingForNewBook = null;
        highlightSelectorStars(0);
        ratingHelpText.textContent = 'טרם נבחר דירוג (ניתן לדרג גם בהמשך)';
    }
}

async function updateBookRating(bookId, newRating) {
    const book = booksState.find(b => b.id === bookId);
    if (!book) return;
    const rating = book.rating === newRating ? null : newRating;
    await mutateCloud(async () => {
        const row = await catalog.rate(bookId, rating);
        booksState = booksState.map(b => b.id === bookId ? row : b);
    }, 'הדירוג נשמר בענן');
}

async function deleteBook(bookId, bookTitle) {
    if (cloudBusy || !isSyncActive) return;
    if (!confirm(`למחוק את הספר "${bookTitle}" מהקטלוג בענן?`)) return;
    await mutateCloud(async () => {
        await catalog.remove(bookId);
        booksState = booksState.filter(b => b.id !== bookId);
        if (selectedAuthorDetail && !booksState.some(b => b.author.trim() === selectedAuthorDetail)) selectedAuthorDetail = null;
    }, 'הספר נמחק מהענן');
}

// User-entered titles and authors must remain text in HTML templates.
function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]));
}

// HELPERS FOR FILTERING & SORTING
function getStartingLetter(title) {
    if (!title) return '';
    const clean = title.trim().replace(/^["'\'`„“«\s\(-]+/, '');
    if (clean.length === 0) return '';
    const firstChar = clean.charAt(0);
    if (HEBREW_LETTERS.includes(firstChar)) {
        return firstChar;
    }
    return firstChar.toUpperCase();
}

function getFilteredBooks() {
    const query = searchInput.value.trim().toLowerCase();
    const ratingFilterVal = ratingFilter.value;
    
    return booksState.filter(book => {
        // 1. Search Query filter (title or author)
        const matchesQuery = book.title.toLowerCase().includes(query) || 
                             book.author.toLowerCase().includes(query);
                             
        // 2. Rating Filter
        let matchesRating = true;
        if (ratingFilterVal === '5') {
            matchesRating = book.rating === 5;
        } else if (ratingFilterVal === '4') {
            matchesRating = book.rating >= 4;
        } else if (ratingFilterVal === '3') {
            matchesRating = book.rating >= 3;
        } else if (ratingFilterVal === 'unrated') {
            matchesRating = book.rating === null || book.rating === undefined || book.rating === 0;
        }
        
        return matchesQuery && matchesRating;
    });
}

// TOAST NOTIFICATIONS
function showToast(message, type = 'success') {
    toast.textContent = message;
    toast.className = `toast ${type}`;
    toast.classList.remove('hidden');
    
    // Auto hide after 3 seconds
    setTimeout(() => {
        toast.classList.add('hidden');
    }, 3000);
}

// BACKUP ACTIONS
function exportBackup() {
    if (!isSyncActive || cloudBusy) return;
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(booksState, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute("download", "catalog_books_backup.json");
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    showToast('קובץ הגיבוי הורד בהצלחה', 'success');
    isBackupDropdownOpen = false;
    backupDropdown.classList.add('hidden');
}

async function importBackup(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
        const importedData = JSON.parse(await file.text());
        if (!Array.isArray(importedData) || !importedData.length) throw new Error('הקובץ אינו מכיל ספרים');
        importedData.forEach(CloudCatalog.clean);
        if (!confirm(`לייבא ${importedData.length} ספרים לענן? ספרים קיימים יעודכנו לפי שם וסופר, וספרים אחרים יישארו בקטלוג.`)) return;
        const saved = await mutateCloud(async () => {
            await catalog.importBooks(importedData);
        }, 'הגיבוי נשמר בענן');
        if (saved) await refreshCatalog();
    } catch (err) { showToast('הייבוא נכשל: ' + err.message, 'error'); }
    isBackupDropdownOpen = false;
    backupDropdown.classList.add('hidden');
}

// MAIN RENDER SELECTOR
function render() {
    viewContentContainer.innerHTML = '';
    
    const filteredBooks = getFilteredBooks();
    
    // If we are in detail view and there are no books matching search/filters for this author, 
    // we still want to show the detail page with empty message, not the general empty state.
    if (filteredBooks.length === 0 && !selectedAuthorDetail) {
        renderEmptyState();
        return;
    }
    
    if (activeView === 'authors') {
        if (selectedAuthorDetail) {
            renderAuthorDetailView(filteredBooks, selectedAuthorDetail);
        } else {
            renderAuthorsView(filteredBooks);
        }
    } else if (activeView === 'alphabet') {
        renderAlphabetView(filteredBooks);
    } else if (activeView === 'all-books') {
        renderAllBooksView(filteredBooks);
    }
}

// RENDER EMPTY STATE
function renderEmptyState() {
    const container = document.createElement('div');
    container.className = 'empty-state card';
    
    container.innerHTML = `
        <svg class="empty-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="12" cy="12" r="10"/>
            <line x1="8" y1="12" x2="16" y2="12"/>
        </svg>
        <h3>לא נמצאו ספרים תואמים</h3>
        <p>נסה לשנות את מילות החיפוש או את מסנני הדירוג.</p>
    `;
    viewContentContainer.appendChild(container);
}

// RENDER STAR UTILITY FOR CARDS
function getStarsHTML(bookId, currentRating) {
    let starsHTML = `<div class="star-rating-display" data-book-id="${escapeHTML(bookId)}">`;
    for (let i = 1; i <= 5; i++) {
        const isFilled = currentRating !== null && currentRating !== undefined && i <= currentRating;
        starsHTML += `
            <span class="display-star ${isFilled ? 'filled' : ''}" 
                  data-star-val="${i}" 
                  title="דרג ${i} כוכבים">
                ★
            </span>`;
    }
    starsHTML += '</div>';
    return starsHTML;
}

function bindStarClickEvents() {
    const displays = document.querySelectorAll('.star-rating-display');
    displays.forEach(display => {
        const bookId = display.getAttribute('data-book-id');
        const stars = display.querySelectorAll('.display-star');
        
        stars.forEach(star => {
            star.addEventListener('click', (e) => {
                e.stopPropagation(); // Prevent accordion toggling if inside header
                const rating = parseInt(star.getAttribute('data-star-val'));
                updateBookRating(bookId, rating);
            });
        });
    });
}

// 1. RENDER VIEW: AUTHORS (GRID/LIST)
function renderAuthorsView(books) {
    const authorsContainer = document.createElement('div');
    authorsContainer.className = 'authors-list';
    
    // Group books by author
    const booksByAuthor = Object.create(null);
    books.forEach(book => {
        const author = book.author.trim();
        if (!booksByAuthor[author]) {
            booksByAuthor[author] = [];
        }
        booksByAuthor[author].push(book);
    });
    
    // Get authors sorted alphabetically
    const sortedAuthors = Object.keys(booksByAuthor).sort((a, b) => a.localeCompare(b, 'he'));
    
    sortedAuthors.forEach(author => {
        const authorBooks = booksByAuthor[author];
        
        // Calculate average rating for this author
        const ratedBooks = authorBooks.filter(b => b.rating !== null && b.rating > 0);
        let avgRatingText = '';
        let avgRatingVal = 0;
        if (ratedBooks.length > 0) {
            const sum = ratedBooks.reduce((acc, curr) => acc + curr.rating, 0);
            avgRatingVal = (sum / ratedBooks.length).toFixed(1);
            avgRatingText = `${avgRatingVal} ★`;
        }
        
        const authorCard = document.createElement('div');
        authorCard.className = 'author-card';
        authorCard.setAttribute('data-author', author);
        authorCard.style.cursor = 'pointer';
        
        authorCard.innerHTML = `
            <div class="author-header">
                <div class="author-meta">
                    <span class="author-name">${escapeHTML(author)}</span>
                </div>
                <div class="author-stats">
                    <span class="badge count">${authorBooks.length} ספרים</span>
                    ${avgRatingText ? `<span class="badge rating">${avgRatingText}</span>` : ''}
                    <svg class="icon chevron-left" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="15 18 9 12 15 6"/>
                    </svg>
                </div>
            </div>
        `;
        
        // Click handler to view author details
        authorCard.addEventListener('click', () => {
            selectedAuthorDetail = author;
            render();
        });
        
        authorsContainer.appendChild(authorCard);
    });
    
    viewContentContainer.appendChild(authorsContainer);
}

// 1B. RENDER VIEW: AUTHOR DETAIL (DEDICATED VIEW FOR AUTHOR BOOKS)
function renderAuthorDetailView(books, authorName) {
    const container = document.createElement('div');
    container.className = 'author-detail-view';
    
    // Get books for this author
    const authorBooks = books.filter(b => b.author.trim() === authorName.trim());
    
    // Calculate stats for this author
    const ratedBooks = authorBooks.filter(b => b.rating !== null && b.rating > 0);
    let avgRatingText = '';
    let avgRatingVal = 0;
    if (ratedBooks.length > 0) {
        const sum = ratedBooks.reduce((acc, curr) => acc + curr.rating, 0);
        avgRatingVal = (sum / ratedBooks.length).toFixed(1);
        avgRatingText = `${avgRatingVal} ★`;
    }
    
    container.innerHTML = `
        <div class="detail-header card" style="margin-bottom: 20px; padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
            <div style="display: flex; align-items: center; gap: 16px;">
                <button id="back-to-authors-btn" class="action-btn outline" title="חזור לרשימת הסופרים">
                    <svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="9 18 15 12 9 6"/>
                    </svg>
                    <span>חזור</span>
                </button>
                <h2 style="font-size: 1.3rem; font-weight: 700; margin: 0;">הספרים של ${escapeHTML(authorName)}</h2>
            </div>
            <div class="author-stats" style="display: flex; align-items: center; gap: 10px;">
                <span class="badge count">${authorBooks.length} ספרים</span>
                ${avgRatingText ? `<span class="badge rating">${avgRatingText}</span>` : ''}
            </div>
        </div>
        
        <div class="author-books-list card" style="display: flex; flex-direction: column; gap: 10px;">
            <!-- Books will be listed here -->
        </div>
    `;
    
    const booksListEl = container.querySelector('.author-books-list');
    
    if (authorBooks.length === 0) {
        booksListEl.innerHTML = `<p style="color: var(--text-muted); text-align: center; padding: 20px;">אין ספרים של סופר זה התואמים את מסנני החיפוש.</p>`;
    } else {
        authorBooks.sort((a,b) => a.title.localeCompare(b.title, 'he')).forEach(book => {
            const bookRow = document.createElement('div');
            bookRow.className = 'book-item';
            bookRow.innerHTML = `
                <span class="book-title">${escapeHTML(book.title)}</span>
                <div class="book-controls">
                    ${getStarsHTML(book.id, book.rating)}
                    <button class="delete-btn" title="מחק ספר" data-id="${escapeHTML(book.id)}" data-title="${escapeHTML(book.title)}">
                        <svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <polyline points="3 6 5 6 21 6"/>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                        </svg>
                    </button>
                </div>
            `;
            
            // Attach long press to reveal delete button
            addLongPressListener(bookRow, () => {
                document.querySelectorAll('.show-delete-active').forEach(el => {
                    if (el !== bookRow) el.classList.remove('show-delete-active');
                });
                bookRow.classList.toggle('show-delete-active');
            });
            
            bookRow.querySelector('.delete-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                deleteBook(book.id, book.title);
            });
            
            booksListEl.appendChild(bookRow);
        });
    }
    
    // Back button event listener
    container.querySelector('#back-to-authors-btn').addEventListener('click', () => {
        selectedAuthorDetail = null;
        render();
    });
    
    viewContentContainer.appendChild(container);
    bindStarClickEvents();
    updateEditControls();
}

// 2. RENDER VIEW: ALPHABET (GRID)
function renderAlphabetView(books) {
    viewContentContainer.innerHTML = '';
    const alphabetContainer = document.createElement('div');
    alphabetContainer.className = 'alphabet-container';
    
    // Group books by starting letter of title
    const booksByLetter = {};
    HEBREW_LETTERS.forEach(letter => {
        booksByLetter[letter] = [];
    });
    
    // Non-Hebrew starting letters fallback container
    const otherLetterGroup = [];
    
    books.forEach(book => {
        const letter = getStartingLetter(book.title);
        if (booksByLetter[letter]) {
            booksByLetter[letter].push(book);
        } else {
            otherLetterGroup.push(book);
        }
    });
    
    // Create alphabet buttons grid
    const alphabetGridEl = document.createElement('div');
    alphabetGridEl.className = 'alphabet-grid';
    
    HEBREW_LETTERS.forEach(letter => {
        const count = booksByLetter[letter].length;
        const letterBtn = document.createElement('button');
        letterBtn.className = `letter-btn ${count > 0 ? 'has-books' : ''} ${selectedAlphabetLetter === letter ? 'active' : ''}`;
        letterBtn.innerHTML = `
            <span>${letter}</span>
            <span class="letter-count-badge">${count}</span>
        `;
        
        letterBtn.addEventListener('click', () => {
            selectedAlphabetLetter = letter;
            renderAlphabetView(books); // Re-render alphabet view to update active letter selection
        });
        
        alphabetGridEl.appendChild(letterBtn);
    });
    
    // If there are non-hebrew letters, add an 'Other' button
    if (otherLetterGroup.length > 0) {
        const otherBtn = document.createElement('button');
        otherBtn.className = `letter-btn has-books ${selectedAlphabetLetter === 'other' ? 'active' : ''}`;
        otherBtn.innerHTML = `
            <span>אחר</span>
            <span class="letter-count-badge">${otherLetterGroup.length}</span>
        `;
        otherBtn.addEventListener('click', () => {
            selectedAlphabetLetter = 'other';
            renderAlphabetView(books);
        });
        alphabetGridEl.appendChild(otherBtn);
    }
    
    alphabetContainer.appendChild(alphabetGridEl);
    
    // Display books for selected letter
    const resultsContainer = document.createElement('div');
    resultsContainer.className = 'alphabet-results';
    
    const activeLetterBooks = selectedAlphabetLetter === 'other' ? otherLetterGroup : (booksByLetter[selectedAlphabetLetter] || []);
    
    if (activeLetterBooks.length === 0) {
        resultsContainer.innerHTML = `
            <div class="empty-state card" style="padding: 30px 20px;">
                <p>אין ספרים המתחילים באות <strong>"${selectedAlphabetLetter}"</strong></p>
            </div>
        `;
    } else {
        const headerEl = document.createElement('h3');
        headerEl.className = 'alphabet-results-header';
        headerEl.textContent = `ספרים המתחילים באות "${selectedAlphabetLetter === 'other' ? 'אחר' : selectedAlphabetLetter}" (${activeLetterBooks.length}):`;
        resultsContainer.appendChild(headerEl);
        
        const listEl = document.createElement('div');
        listEl.className = 'authors-books-list';
        listEl.style.padding = '0';
        listEl.style.border = 'none';
        
        // Sort active books by title
        activeLetterBooks.sort((a,b) => a.title.localeCompare(b.title, 'he')).forEach(book => {
            const bookRow = document.createElement('div');
            bookRow.className = 'book-item';
            bookRow.innerHTML = `
                <span class="book-title">
                    <strong>${escapeHTML(book.title)}</strong>
                    <span style="color: var(--text-muted); font-size: 0.85rem; margin-right: 8px;">מאת ${escapeHTML(book.author)}</span>
                </span>
                <div class="book-controls">
                    ${getStarsHTML(book.id, book.rating)}
                    <button class="delete-btn" title="מחק ספר" data-id="${escapeHTML(book.id)}" data-title="${escapeHTML(book.title)}">
                        <svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <polyline points="3 6 5 6 21 6"/>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                        </svg>
                    </button>
                </div>
            `;
            
            // Attach long press to reveal delete button
            addLongPressListener(bookRow, () => {
                document.querySelectorAll('.show-delete-active').forEach(el => {
                    if (el !== bookRow) el.classList.remove('show-delete-active');
                });
                bookRow.classList.toggle('show-delete-active');
            });
            
            bookRow.querySelector('.delete-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                deleteBook(book.id, book.title);
            });
            
            listEl.appendChild(bookRow);
        });
        
        resultsContainer.appendChild(listEl);
    }
    
    alphabetContainer.appendChild(resultsContainer);
    viewContentContainer.appendChild(alphabetContainer);
    bindStarClickEvents();
    updateEditControls();
}

// 3. RENDER VIEW: ALL BOOKS (GRID LAYOUT)
function renderAllBooksView(books) {
    const gridContainer = document.createElement('div');
    gridContainer.className = 'all-books-grid';
    
    // Sort books based on sortSelect value
    const sortVal = sortSelect.value;
    const sortedBooks = [...books];
    
    sortedBooks.sort((a, b) => {
        if (sortVal === 'title-asc') {
            return a.title.localeCompare(b.title, 'he');
        } else if (sortVal === 'author-asc') {
            return a.author.localeCompare(b.author, 'he') || a.title.localeCompare(b.title, 'he');
        } else if (sortVal === 'rating-desc') {
            // Unrated books are treated as 0 for sorting
            const rA = a.rating || 0;
            const rB = b.rating || 0;
            return rB - rA || a.title.localeCompare(b.title, 'he');
        } else if (sortVal === 'rating-asc') {
            const rA = a.rating || 0;
            const rB = b.rating || 0;
            return rA - rB || a.title.localeCompare(b.title, 'he');
        }
        return 0;
    });
    
    sortedBooks.forEach(book => {
        const bookCard = document.createElement('div');
        bookCard.className = 'book-card';
        bookCard.innerHTML = `
            <div class="book-card-header">
                <div>
                    <h3 class="book-card-title" title="${escapeHTML(book.title)}">${escapeHTML(book.title)}</h3>
                    <div class="book-card-author">${escapeHTML(book.author)}</div>
                </div>
                <button class="delete-btn" title="מחק ספר" data-id="${escapeHTML(book.id)}" data-title="${escapeHTML(book.title)}">
                    <svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="3 6 5 6 21 6"/>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                    </svg>
                </button>
            </div>
            <div class="book-card-footer">
                ${getStarsHTML(book.id, book.rating)}
            </div>
        `;
        
        // Attach long press to reveal delete button
        addLongPressListener(bookCard, () => {
            document.querySelectorAll('.show-delete-active').forEach(el => {
                if (el !== bookCard) el.classList.remove('show-delete-active');
            });
            bookCard.classList.toggle('show-delete-active');
        });
        
        bookCard.querySelector('.delete-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            deleteBook(book.id, book.title);
        });
        
        gridContainer.appendChild(bookCard);
    });
    
    viewContentContainer.appendChild(gridContainer);
    bindStarClickEvents();
    updateEditControls();
}

// LONG PRESS UTILITY TO DETECT TOUCH AND HOLD
function addLongPressListener(element, callback) {
    let timer = null;
    const delay = 700; // 700ms long press duration
    
    function start(e) {
        // Prevent right click trigger or non-primary triggers
        if (e.type === 'mousedown' && e.button !== 0) return;
        
        timer = setTimeout(() => {
            callback(e);
        }, delay);
    }
    
    function cancel() {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
    }
    
    // Mouse Events
    element.addEventListener('mousedown', start);
    element.addEventListener('mouseup', cancel);
    element.addEventListener('mouseleave', cancel);
    
    // Touch Events (mobile friendly)
    element.addEventListener('touchstart', start, { passive: true });
    element.addEventListener('touchend', cancel);
    element.addEventListener('touchcancel', cancel);
}

