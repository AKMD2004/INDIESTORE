(() => {
    'use strict';

    if (!Element.prototype.matches) {
        Element.prototype.matches = Element.prototype.msMatchesSelector || Element.prototype.webkitMatchesSelector;
    }
    if (!Element.prototype.closest) {
        Element.prototype.closest = function closest(selector) {
            let element = this;
            while (element && element.nodeType === 1) {
                if (element.matches && element.matches(selector)) return element;
                element = element.parentElement;
            }
            return null;
        };
    }
    if (!Node.prototype.append) {
        Node.prototype.append = function append() {
            for (let index = 0; index < arguments.length; index += 1) {
                const value = arguments[index];
                this.appendChild(value && value.nodeType ? value : document.createTextNode(String(value)));
            }
        };
    }

    const CART_STORAGE_KEY = 'indiestore-cart';
    const SESSION_STORAGE_KEY = 'indiestore-session';
    const LEGACY_USER_STORAGE_KEY = 'indiestore-user';
    const FALLBACK_IMAGE = 'https://images.unsplash.com/photo-1542751371-adc38448a05e?auto=format&fit=crop&w=1400&q=85';
    const IMAGE_FALLBACKS = {
        survival: 'https://images.unsplash.com/photo-1511512578047-dfb367046420?auto=format&fit=crop&w=900&q=85',
        racing: 'https://images.unsplash.com/photo-1601042879364-f3947d3f9c16?auto=format&fit=crop&w=900&q=85'
    };

    const API_BASE = (() => {
        const meta = document.querySelector('meta[name="api-base-url"]');
        const configured = window.API_BASE_URL || window.INDIESTORE_API_BASE || (meta && meta.content);
        if (configured) {
            const value = String(configured).replace(/\/$/, '');
            return /\/api$/i.test(value) ? value : `${value}/api`;
        }
        const protocol = window.location.protocol;
        if (protocol === 'file:') return 'http://localhost:3000/api';
        return '/api';
    })();

    const currency = new Intl.NumberFormat('tr-TR', {
        style: 'currency',
        currency: 'TRY'
    });

    const elements = {
        indieGrid: document.querySelector('#indie-games'),
        popularGrid: document.querySelector('.popular-grid'),
        searchInput: document.querySelector('#game-search'),
        emptySearch: document.querySelector('#empty-search'),
        catalogStatus: document.querySelector('#catalog-status'),
        filterButtons: Array.prototype.slice.call(document.querySelectorAll('[data-filter]')),
        cartBackdrop: document.querySelector('#cart-backdrop'),
        cartPanel: document.querySelector('#cart-panel'),
        cartItems: document.querySelector('#cart-items'),
        cartCount: document.querySelector('#cart-count'),
        cartTotal: document.querySelector('#cart-total'),
        checkoutButton: document.querySelector('#checkout-button'),
        toast: document.querySelector('#toast'),
        accountTrigger: document.querySelector('[data-open-account]'),
        accountBackdrop: document.querySelector('#account-backdrop'),
        accountDialog: document.querySelector('#account-dialog'),
        accountAuth: document.querySelector('#account-auth'),
        authTabs: Array.prototype.slice.call(document.querySelectorAll('[data-auth-tab]')),
        loginForm: document.querySelector('#login-form'),
        loginEmail: document.querySelector('#login-email'),
        loginPassword: document.querySelector('#login-password'),
        registerForm: document.querySelector('#register-form'),
        registerUsername: document.querySelector('#register-username'),
        registerEmail: document.querySelector('#register-email'),
        registerPassword: document.querySelector('#register-password'),
        registerRole: document.querySelector('#register-role'),
        accountError: document.querySelector('#account-error'),
        accountSignedIn: document.querySelector('#account-signed-in'),
        myKeysList: document.querySelector('#my-keys-list'),
        detailsBackdrop: document.querySelector('#details-backdrop'),
        detailsDialog: document.querySelector('#details-dialog'),
        reviewForm: document.querySelector('#review-form'),
        developerWorkspace: document.querySelector('#developer-workspace'),
        adminWorkspace: document.querySelector('#admin-workspace')
    };

    const fallbackDemoGames = [
        {
            id: 'shadows-of-pixel',
            title: 'Shadows of Pixel',
            description: 'Piksel sanatın içinden yükselen, unutulmaz bir macera.',
            price: 249,
            image: 'https://images.unsplash.com/photo-1550745165-9bc0b252726f?auto=format&fit=crop&w=900&q=85',
            imageAlt: 'Renkli retro oyun konsolları',
            category: 'adventure',
            genre: 'ROL YAPMA',
            rating: 4.8,
            isIndie: true
        },
        {
            id: 'quantum-maze',
            title: 'Quantum Maze',
            description: 'Her adımda kuralları değişen bir boyut bulmacası.',
            price: 179,
            image: 'https://images.unsplash.com/photo-1498736297812-3a08021f206f?auto=format&fit=crop&w=900&q=85',
            imageAlt: 'Karanlık bir salonda yan yana duran arcade makineleri',
            category: 'adventure',
            genre: 'BULMACA · MACERA',
            rating: 4.7,
            isIndie: true
        },
        {
            id: 'empire-builder-mini',
            title: 'Empire Builder Mini',
            description: 'Küçük bir yerleşimden kendi imparatorluğuna.',
            price: 319,
            image: 'https://images.unsplash.com/photo-1511512578047-dfb367046420?auto=format&fit=crop&w=900&q=85',
            imageAlt: 'Karanlık bir salonda sıralı arcade makineleri',
            category: 'strategy',
            genre: 'STRATEJİ',
            rating: 4.6,
            isIndie: true
        },
        {
            id: 'cyber-strike-force',
            title: 'Cyber Strike Force',
            description: 'Takımını kur, geleceği kurtar.',
            price: 599,
            image: 'https://images.unsplash.com/photo-1601042879364-f3947d3f9c16?auto=format&fit=crop&w=900&q=85',
            imageAlt: 'Yağmurlu bir gecede neon ışıklı şehir sokağı',
            category: 'action',
            genre: 'AKSİYON',
            isIndie: false
        },
        {
            id: 'nitro-velocity',
            title: 'Nitro Velocity',
            description: 'Gece şehri, son sürat ve sen.',
            price: 429,
            image: 'https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=900&q=85',
            imageAlt: 'Gün batımında sportif bir otomobil',
            category: 'action',
            genre: 'YARIŞ',
            isIndie: false
        },
        {
            id: 'wilderness-survival',
            title: 'Wilderness Survival',
            description: 'Doğada tek başına. Hazır mısın?',
            price: 489,
            image: 'https://images.unsplash.com/photo-1472396961693-142e6e269027?auto=format&fit=crop&w=900&q=85',
            imageAlt: 'Ormanlık arazide geyikler ve dağlar',
            category: 'adventure',
            genre: 'HAYATTA KALMA',
            isIndie: false
        },
        {
            id: 'stellar-explorer',
            title: 'Stellar Explorer',
            description: 'Galaksinin ucunda yeni bir başlangıç.',
            price: 699,
            image: 'https://images.unsplash.com/photo-1462332420958-a05d1e002413?auto=format&fit=crop&w=900&q=85',
            imageAlt: 'Renkli yıldız bulutsularıyla dolu uzay',
            category: 'adventure',
            genre: 'KEŞİF',
            isIndie: false
        }
    ];

    let games = [];
    let cart = loadStoredCart();
    let session = loadStoredSession();
    let activeFilter = 'all';
    let cartIsOpen = false;
    let accountIsOpen = false;
    let detailsIsOpen = false;
    let activeAuthTab = 'login';
    let backendConnected = false;
    let toastTimer;
    let drawerCloseTimer;
    let lastFocusedElement;
    let activeDetailsGameId = '';
    let checkoutIdempotencyKey = '';

    function sendRequest(url, options) {
        if (typeof window.fetch === 'function') return window.fetch(url, options);
        return new Promise((resolve, reject) => {
            const request = new XMLHttpRequest();
            request.open(options.method || 'GET', url, true);
            Object.keys(options.headers || {}).forEach((name) => {
                request.setRequestHeader(name, options.headers[name]);
            });
            request.onreadystatechange = () => {
                if (request.readyState !== 4) return;
                resolve({
                    ok: request.status >= 200 && request.status < 300,
                    status: request.status,
                    json() {
                        try {
                            return Promise.resolve(JSON.parse(request.responseText || '{}'));
                        } catch (error) {
                            return Promise.resolve({});
                        }
                    }
                });
            };
            request.onerror = () => reject(new Error('Sunucuya bağlanılamadı.'));
            request.send(options.body || null);
        });
    }

    async function apiRequest(endpoint, options = {}) {
        const headers = {
            'Content-Type': 'application/json',
            ...(options.headers || {})
        };
        if (session && session.token) {
            headers['Authorization'] = `Bearer ${session.token}`;
        }

        const response = await sendRequest(`${API_BASE}${endpoint}`, {
            ...options,
            headers
        });

        let data = {};
        try {
            data = await response.json();
        } catch (_err) {
            data = {};
        }

        if (!response.ok) {
            const error = new Error(data.error || `Sunucu hatası (${response.status})`);
            error.status = response.status;
            throw error;
        }
        return data;
    }

    function dispatchAuthEvent(detail) {
        window.dispatchEvent(new CustomEvent('indiestore:auth', { detail }));
    }

    const authService = {
        async login(payload) {
            const data = await apiRequest('/auth/login', {
                method: 'POST',
                body: JSON.stringify(payload)
            });
            const nextSession = {
                displayName: (data.user && data.user.username) || payload.email.split('@')[0],
                email: (data.user && data.user.email) || payload.email,
                role: (data.user && data.user.role) || 'Oyuncu',
                developerVerified: Boolean(data.user && data.user.developerVerified),
                token: data.token || '',
                loggedIn: true
            };
            dispatchAuthEvent({ action: 'login', payload: nextSession });
            return nextSession;
        },
        async register(payload) {
            const data = await apiRequest('/auth/register', {
                method: 'POST',
                body: JSON.stringify(payload)
            });
            const nextSession = {
                displayName: (data.user && data.user.username) || payload.username,
                email: (data.user && data.user.email) || payload.email,
                role: (data.user && data.user.role) || payload.role || 'Oyuncu',
                developerVerified: Boolean(data.user && data.user.developerVerified),
                token: data.token || '',
                loggedIn: true
            };
            dispatchAuthEvent({ action: 'register', payload: nextSession });
            return nextSession;
        },
        logout() {
            dispatchAuthEvent({ action: 'logout', payload: null });
            return { displayName: '', email: '', role: 'Oyuncu', token: '', loggedIn: false };
        }
    };
    window.indiestoreAuthService = authService;

    function normalizeGame(game) {
        if (!game || typeof game !== 'object') return null;

        const id = typeof game.id === 'string'
            ? game.id.trim()
            : typeof game.id === 'number' && Number.isFinite(game.id)
                ? String(game.id)
                : '';
        const title = typeof game.title === 'string' ? game.title.trim() : '';
        const image = typeof game.image === 'string' ? game.image.trim() : '';
        if (
            (typeof game.price !== 'number' && typeof game.price !== 'string') ||
            (typeof game.price === 'string' && !game.price.trim())
        ) return null;
        const price = Number(game.price);
        const category = typeof game.category === 'string' ? game.category.trim().toLowerCase() : 'adventure';

        if (!id || !title || !Number.isFinite(price) || price < 0) return null;
        if (image && !/^(https?:\/\/|\/(?!\/))/i.test(image)) return null;

        return {
            id,
            title,
            description: typeof game.description === 'string' ? game.description.trim() : '',
            developer: typeof game.developer === 'string' ? game.developer.trim() : '',
            price,
            image,
            imageAlt: typeof game.imageAlt === 'string' && game.imageAlt.trim() ? game.imageAlt.trim() : `${title} oyun görseli`,
            category: ['adventure', 'action', 'strategy'].includes(category) ? category : 'adventure',
            genre: typeof game.genre === 'string' && game.genre.trim() ? game.genre.trim() : 'MACERA',
            rating: game.rating !== null && game.rating !== undefined && Number.isFinite(Number(game.rating))
                ? Number(game.rating)
                : null,
            isIndie: game.isIndie === true,
            developerVerified: game.developerVerified === true,
            stock: Number.isFinite(Number(game.stock)) ? Number(game.stock) : null
        };
    }

    function normalizeGames(payload) {
        const list = Array.isArray(payload) ? payload : payload && payload.games;
        if (!Array.isArray(list)) throw new Error('Oyun kataloğu beklenen biçimde değil.');

        const normalized = [];
        const ids = new Set();
        list.forEach((entry) => {
            const game = normalizeGame(entry);
            if (!game || ids.has(game.id)) return;
            ids.add(game.id);
            normalized.push(game);
        });
        if (list.length > 0 && normalized.length === 0) {
            throw new Error('Oyun kataloğunda kullanılabilir oyun kaydı bulunamadı.');
        }

        return normalized;
    }

    function loadStoredCart() {
        try {
            const savedCart = JSON.parse(window.localStorage.getItem(CART_STORAGE_KEY) || '[]');
            if (!Array.isArray(savedCart)) return [];

            const mergedItems = new Map();
            savedCart.forEach((item) => {
                if (!item || typeof item !== 'object') return;

                const legacyGame = fallbackDemoGames.find((game) => game.title === item.title);
                const gameId = typeof item.gameId === 'string' ? item.gameId : (legacyGame && legacyGame.id);
                const image = typeof item.image === 'string' && /^(https?:\/\/|\/(?!\/))/i.test(item.image)
                    ? item.image
                    : (legacyGame && legacyGame.image) || FALLBACK_IMAGE;
                const price = Number(item.price);
                const quantity = Number(item.quantity);

                if (
                    typeof gameId !== 'string' ||
                    typeof item.title !== 'string' ||
                    !gameId.trim() ||
                    !item.title.trim() ||
                    !Number.isFinite(price) ||
                    price < 0 ||
                    !Number.isSafeInteger(quantity) ||
                    quantity < 1
                ) {
                    return;
                }

                const existing = mergedItems.get(gameId);
                if (existing) {
                    existing.quantity = Math.min(Number.MAX_SAFE_INTEGER, existing.quantity + quantity);
                } else {
                    mergedItems.set(gameId, { gameId, title: item.title.trim(), image, price, quantity });
                }
            });
            return [...mergedItems.values()];
        } catch (_error) {
            return [];
        }
    }

    function loadStoredSession() {
        try {
            window.localStorage.removeItem(LEGACY_USER_STORAGE_KEY);
            const savedSession = JSON.parse(window.localStorage.getItem(SESSION_STORAGE_KEY) || 'null');
            if (!savedSession || savedSession.loggedIn !== true || typeof savedSession.displayName !== 'string' || !savedSession.displayName.trim()) {
                return { displayName: '', email: '', role: 'Oyuncu', token: '', loggedIn: false };
            }
            return {
                displayName: savedSession.displayName.trim(),
                email: typeof savedSession.email === 'string' ? savedSession.email : '',
                role: ['Oyuncu', 'Geliştirici', 'Yönetici'].includes(savedSession.role) ? savedSession.role : 'Oyuncu',
                developerVerified: savedSession.developerVerified === true,
                token: typeof savedSession.token === 'string' ? savedSession.token : '',
                loggedIn: true
            };
        } catch (_error) {
            return { displayName: '', email: '', role: 'Oyuncu', token: '', loggedIn: false };
        }
    }

    function persistSession() {
        try {
            if (!session.loggedIn) {
                window.localStorage.removeItem(SESSION_STORAGE_KEY);
                return true;
            }
            window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
                displayName: session.displayName,
                email: session.email,
                role: session.role,
                developerVerified: session.developerVerified === true,
                token: session.token,
                loggedIn: true
            }));
            return true;
        } catch (_error) {
            return false;
        }
    }

    function persistCart() {
        try {
            window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
        } catch (_error) {
            showToast('Sepet tarayıcıya kaydedilemedi.');
        }
    }

    function createElement(tagName, className, text) {
        const element = document.createElement(tagName);
        if (className) element.className = className;
        if (text !== undefined) element.textContent = text;
        return element;
    }

    function replaceChildren(element) {
        while (element.firstChild) element.removeChild(element.firstChild);
        for (let index = 1; index < arguments.length; index += 1) {
            const child = arguments[index];
            element.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
        }
    }

    function formIsValid(form) {
        if (typeof form.reportValidity === 'function') return form.reportValidity();
        return typeof form.checkValidity !== 'function' || form.checkValidity();
    }

    function createAddButton(game, indie) {
        const button = createElement('button', indie ? 'add-button' : 'icon-add', indie ? '' : '+');
        button.type = 'button';
        button.dataset.addToCart = '';
        button.dataset.gameId = game.id;
        button.setAttribute('aria-label', `${game.title} oyununu sepete ekle`);
        if (game.stock === 0) {
            button.disabled = true;
            button.setAttribute('aria-label', `${game.title} stokta yok`);
            if (indie) button.textContent = 'Stokta yok';
        }

        if (indie && game.stock !== 0) {
            button.append(document.createTextNode('Sepete ekle '));
            button.append(createElement('span', '', '+'));
            button.lastElementChild.setAttribute('aria-hidden', 'true');
        }

        return button;
    }

    function attachImageFallback(image, fallbackUrl, fallbackText) {
        image.onerror = () => {
            if (fallbackUrl && image.src !== fallbackUrl && !image.dataset.fallbackAttempted) {
                image.dataset.fallbackAttempted = 'true';
                image.src = fallbackUrl;
                return;
            }

            image.hidden = true;
            const container = image.parentElement;
            if (!container || container.querySelector('.image-fallback-text')) return;
            container.classList.add('image-unavailable');
            container.append(createElement('span', 'image-fallback-text', fallbackText));
        };
    }

    function createDetailsButton(game) {
        const button = createElement('button', 'details-button', 'Detaylar');
        button.type = 'button';
        button.dataset.gameDetails = game.id;
        button.setAttribute('aria-label', `${game.title} oyun detaylarını görüntüle`);
        return button;
    }

    function createGameCard(game) {
        const indie = game.isIndie;
        const card = createElement('article', `game-card ${indie ? 'indie-card' : 'popular-card'}`);
        card.dataset.gameCard = '';
        card.dataset.gameId = game.id;
        card.dataset.category = game.category;
        card.dataset.title = game.title;

        const art = createElement('div', indie ? 'card-art' : 'popular-art');
        const image = createElement('img');
        image.src = game.image || FALLBACK_IMAGE;
        image.alt = game.imageAlt;
        image.loading = 'lazy';
        image.decoding = 'async';
        const normalizedTitle = game.title.toLocaleLowerCase('tr-TR');
        const fallbackImage = normalizedTitle.includes('survival')
            ? IMAGE_FALLBACKS.survival
            : normalizedTitle.includes('nitro')
                ? IMAGE_FALLBACKS.racing
                : FALLBACK_IMAGE;
        attachImageFallback(image, fallbackImage, game.title);
        art.append(image);

        if (indie) {
            art.append(createElement('span', 'indie-badge', 'BAĞIMSIZ YAPIM'));
        } else {
            art.append(createElement('span', 'game-tag', game.genre));
        }

        const info = createElement('div', indie ? 'card-content' : 'popular-info');
        if (indie) {
            const meta = createElement('div', 'card-meta');
            meta.append(createElement('span', '', game.genre));
            if (game.rating !== null) meta.append(createElement('span', 'rating', `${game.rating.toFixed(1)} puan`));
            info.append(meta);
        }
        if (game.developerVerified) {
            info.append(createElement('span', 'verification-badge', '✓ Doğrulanmış geliştirici'));
        }

        info.append(
            createElement('h3', '', game.title),
            createElement('p', '', game.description)
        );

        const footer = createElement('div', 'card-footer');
        footer.append(
            createElement('span', 'price', currency.format(game.price)),
            createDetailsButton(game),
            createAddButton(game, indie)
        );
        info.append(footer);
        card.append(art, info);

        return card;
    }

    function renderGames() {
        const indieFragment = document.createDocumentFragment();
        const popularFragment = document.createDocumentFragment();

        games.forEach((game) => {
            (game.isIndie ? indieFragment : popularFragment).append(createGameCard(game));
        });

        replaceChildren(elements.indieGrid, indieFragment);
        replaceChildren(elements.popularGrid, popularFragment);
        applyFilters();
    }

    function applyFilters(backendMode) {
        const query = elements.searchInput.value.trim().toLocaleLowerCase('tr-TR');
        const visibleGameIds = new Set(games.filter((game) => {
            const matchesCategory = activeFilter === 'all' || game.category === activeFilter;
            const searchableText = `${game.title} ${game.developer} ${game.genre} ${game.description}`.toLocaleLowerCase('tr-TR');
            const matchesQuery = !query || searchableText.includes(query);
            return matchesCategory && matchesQuery;
        }).map((game) => game.id));

        Array.prototype.slice.call(document.querySelectorAll('[data-game-card]')).forEach((card) => {
            card.hidden = !visibleGameIds.has(card.dataset.gameId);
        });
        elements.emptySearch.hidden = visibleGameIds.size > 0;
        const connected = typeof backendMode === 'boolean' ? backendMode : backendConnected;
        const suffix = connected ? ' (Sunucu bağlantısı aktif)' : ' (Yerel katalog)';
        elements.catalogStatus.textContent = `${visibleGameIds.size} oyun gösteriliyor.${suffix}`;
        elements.catalogStatus.hidden = false;
    }

    async function loadGames() {
        elements.indieGrid.setAttribute('aria-busy', 'true');
        elements.popularGrid.setAttribute('aria-busy', 'true');
        const skeletons = document.createDocumentFragment();
        for (let index = 0; index < 3; index += 1) {
            const card = createElement('article', 'game-card skeleton-card');
            card.setAttribute('aria-hidden', 'true');
            card.append(createElement('div', 'skeleton-art'), createElement('div', 'skeleton-copy'));
            skeletons.appendChild(card);
        }
        replaceChildren(elements.indieGrid, skeletons);
        let connected = false;
        try {
            const payload = await apiRequest('/games');
            games = normalizeGames(payload);
            connected = true;
        } catch (error) {
            console.warn(`[catalog] Backend unavailable; showing local demo catalog: ${error.message}`);
            games = normalizeGames(fallbackDemoGames);
        }
        backendConnected = connected;
        if (connected) {
            let priceChanged = false;
            cart.forEach((item) => {
                const game = games.find((catalogGame) => catalogGame.id === item.gameId);
                if (game && (item.price !== game.price || item.title !== game.title)) {
                    item.price = game.price;
                    item.title = game.title;
                    item.image = game.image || FALLBACK_IMAGE;
                    priceChanged = true;
                }
            });
            if (priceChanged) {
                persistCart();
                renderCart();
                showToast('Sepetindeki fiyatlar güncel katalogla eşitlendi.');
            }
        }
        renderGames();
        applyFilters(connected);
        elements.indieGrid.setAttribute('aria-busy', 'false');
        elements.popularGrid.setAttribute('aria-busy', 'false');
    }

    function renderCart() {
        const itemCount = cart.reduce((sum, item) => sum + item.quantity, 0);
        const total = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
        elements.cartCount.textContent = String(itemCount);
        elements.cartTotal.textContent = currency.format(total);
        replaceChildren(elements.cartItems);

        if (cart.length === 0) {
            const emptyState = createElement('div', 'cart-empty');
            emptyState.append(
                createElement('span', 'cart-empty-icon', '＋'),
                createElement('span', '', 'Sepetin şimdilik boş. Yeni bir oyun keşfetmeye ne dersin?')
            );
            emptyState.firstElementChild.setAttribute('aria-hidden', 'true');
            elements.cartItems.append(emptyState);
            return;
        }

        const fragment = document.createDocumentFragment();
        cart.forEach((item, index) => {
            const row = createElement('article', 'cart-row');
            const image = createElement('img');
            image.src = item.image || FALLBACK_IMAGE;
            image.alt = '';
            image.loading = 'lazy';
            image.decoding = 'async';
            attachImageFallback(image, FALLBACK_IMAGE, item.title);

            const details = document.createElement('div');
            details.append(
                createElement('h3', '', item.title),
                createElement('p', '', `${currency.format(item.price)} × ${item.quantity}`)
            );

            const actions = createElement('div', 'cart-row-end');
            const quantity = createElement('div', 'quantity-controls');
            const decreaseButton = createElement('button', 'quantity-button', '−');
            decreaseButton.type = 'button';
            decreaseButton.dataset.quantityChange = '-1';
            decreaseButton.dataset.cartIndex = String(index);
            decreaseButton.setAttribute('aria-label', `${item.title} miktarını azalt`);
            const quantityLabel = createElement('span', 'quantity-value', String(item.quantity));
            quantityLabel.setAttribute('aria-label', 'Adet');
            const increaseButton = createElement('button', 'quantity-button', '+');
            increaseButton.type = 'button';
            increaseButton.dataset.quantityChange = '1';
            increaseButton.dataset.cartIndex = String(index);
            increaseButton.setAttribute('aria-label', `${item.title} miktarını artır`);
            quantity.append(decreaseButton, quantityLabel, increaseButton);
            const removeButton = createElement('button', 'remove-item', 'Kaldır');
            removeButton.type = 'button';
            removeButton.dataset.removeItem = String(index);
            removeButton.setAttribute('aria-label', `${item.title} oyununu sepetten kaldır`);
            actions.append(
                createElement('strong', '', currency.format(item.price * item.quantity)),
                quantity,
                removeButton
            );

            row.append(image, details, actions);
            fragment.append(row);
        });
        elements.cartItems.append(fragment);
    }

    function showToast(message) {
        elements.toast.textContent = message;
        elements.toast.classList.add('is-visible');
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => elements.toast.classList.remove('is-visible'), 3200);
    }

    function openCart() {
        if (cartIsOpen) return;
        cartIsOpen = true;
        lastFocusedElement = document.activeElement;
        window.clearTimeout(drawerCloseTimer);
        elements.cartBackdrop.hidden = false;
        elements.cartBackdrop.removeAttribute('aria-hidden');
        syncModalBodyLock();
        void elements.cartBackdrop.offsetWidth;
        elements.cartBackdrop.classList.add('is-open');
        elements.cartPanel.focus();
    }

    function closeCart() {
        if (!cartIsOpen) return;
        cartIsOpen = false;
        elements.cartBackdrop.classList.remove('is-open');
        syncModalBodyLock();
        if (lastFocusedElement instanceof HTMLElement && document.documentElement.contains(lastFocusedElement)) {
            lastFocusedElement.focus();
        }
        elements.cartBackdrop.setAttribute('aria-hidden', 'true');
        window.clearTimeout(drawerCloseTimer);
        drawerCloseTimer = window.setTimeout(() => {
            if (!cartIsOpen) elements.cartBackdrop.hidden = true;
        }, 240);
    }

    function onDrawerTransitionEnd(event) {
        if (event.target !== elements.cartBackdrop || event.propertyName !== 'opacity' || cartIsOpen) return;
        window.clearTimeout(drawerCloseTimer);
        elements.cartBackdrop.hidden = true;
    }

    function addGameToCart(gameId) {
        const game = games.find((item) => item.id === gameId);
        if (!game) {
            showToast('Bu oyun artık mağazada bulunmuyor.');
            return;
        }

        const existingItem = cart.find((item) => item.gameId === game.id);
        const nextQuantity = (existingItem ? existingItem.quantity : 0) + 1;

        if (existingItem) {
            existingItem.quantity = nextQuantity;
            existingItem.title = game.title;
            existingItem.image = game.image;
            existingItem.price = game.price;
        } else {
            cart.push({
                gameId: game.id,
                title: game.title,
                image: game.image || FALLBACK_IMAGE,
                price: game.price,
                quantity: 1
            });
        }

        persistCart();
        renderCart();
        showToast(`${game.title} sepetine eklendi.`);
        openCart();
    }

    function removeCartItem(index) {
        if (!Number.isInteger(index) || index < 0 || index >= cart.length) return;
        cart.splice(index, 1);
        persistCart();
        renderCart();
        const nextIndex = Math.min(index, cart.length - 1);
        const nextControl = nextIndex >= 0
            ? elements.cartItems.querySelector(`[data-cart-index="${nextIndex}"][data-quantity-change="1"]`)
            : null;
        (nextControl || elements.cartPanel.querySelector('[data-close-cart]')).focus();
    }

    function changeCartQuantity(index, delta) {
        if (!Number.isInteger(index) || index < 0 || index >= cart.length) return;
        const item = cart[index];
        if (delta < 0 && item.quantity === 1) {
            removeCartItem(index);
            return;
        }
        item.quantity += delta;
        persistCart();
        renderCart();
        const nextControl = elements.cartItems.querySelector(`[data-cart-index="${index}"][data-quantity-change="${delta}"]`);
        if (nextControl) nextControl.focus();
    }

    function syncModalBodyLock() {
        document.body.classList.toggle('cart-open', cartIsOpen || accountIsOpen || detailsIsOpen);
    }

    async function loadMyKeys() {
        if (!elements.myKeysList) return;
        if (!session.loggedIn || !session.token) {
            replaceChildren(elements.myKeysList);
            return;
        }
        elements.myKeysList.textContent = 'Anahtarlar yükleniyor...';
        try {
            const data = await apiRequest('/orders/my-keys');
            const keys = Array.isArray(data.keys) ? data.keys : [];
            replaceChildren(elements.myKeysList);
            if (keys.length === 0) {
                elements.myKeysList.append(createElement('p', 'my-keys-empty', 'Henüz satın alınmış oyun anahtarın yok.'));
                return;
            }
            const frag = document.createDocumentFragment();
            keys.forEach((k) => {
                const row = createElement('div', 'my-key-item');
                row.append(
                    createElement('strong', '', k.title),
                    createElement('span', 'my-key-code', k.key_code)
                );
                frag.append(row);
            });
            elements.myKeysList.append(frag);
        } catch (_err) {
            replaceChildren(elements.myKeysList,
                createElement('p', 'my-keys-empty', 'Anahtar listesi alınamadı.')
            );
        }
    }

    async function refreshAccountSession() {
        if (!session.loggedIn || !session.token) return;
        try {
            const data = await apiRequest('/auth/me');
            if (!data.user) return;
            session.displayName = data.user.username || session.displayName;
            session.email = data.user.email || session.email;
            session.role = data.user.role || 'Oyuncu';
            session.developerVerified = data.user.developerVerified === true;
            persistSession();
            renderAccountState();
        } catch (error) {
            console.warn(`[auth] Account details could not be refreshed: ${error.message}`);
        }
    }

    async function loadDeveloperAnalytics() {
        const list = document.querySelector('#developer-analytics');
        if (!list) return;
        replaceChildren(list, createElement('p', 'workspace-status', 'Analizler yükleniyor...'));
        try {
            const data = await apiRequest('/developer/analytics');
            replaceChildren(list);
            (data.games || []).forEach((game) => {
                const row = createElement('article', 'workspace-row');
                row.append(
                    createElement('strong', '', game.title),
                    createElement('span', '', `${game.sales} satış · ${currency.format(Number(game.revenue || 0))} · ${game.stock} stok`)
                );
                list.appendChild(row);
            });
            if (!data.games || data.games.length === 0) {
                list.appendChild(createElement('p', 'workspace-status', 'Henüz oyununuz yok.'));
            }
        } catch (error) {
            replaceChildren(list, createElement('p', 'workspace-error', error.message));
        }
    }

    function renderAdminList(element, rows, action, label, titleKey) {
        replaceChildren(element);
        if (!rows.length) {
            element.appendChild(createElement('p', 'workspace-status', 'Bekleyen kayıt yok.'));
            return;
        }
        rows.forEach((entry) => {
            const row = createElement('article', 'workspace-row');
            row.append(createElement('strong', '', entry[titleKey]));
            const button = createElement('button', 'button button-secondary moderation-action', label);
            button.type = 'button';
            button.dataset.adminAction = action;
            button.dataset.recordId = String(entry.id);
            row.appendChild(button);
            element.appendChild(row);
        });
    }

    async function loadAdminQueues() {
        try {
            const results = await Promise.all([
                apiRequest('/admin/developers/pending'),
                apiRequest('/admin/games/pending'),
                apiRequest('/admin/reviews')
            ]);
            renderAdminList(document.querySelector('#admin-developers'), results[0].developers || [], 'verify-developer', 'Doğrula', 'username');
            renderAdminList(document.querySelector('#admin-games'), results[1].games || [], 'approve-game', 'Onayla', 'title');
            const reviewList = document.querySelector('#admin-reviews');
            replaceChildren(reviewList);
            const reviews = results[2].reviews || [];
            if (!reviews.length) reviewList.appendChild(createElement('p', 'workspace-status', 'Değerlendirme bulunamadı.'));
            reviews.forEach((review) => {
                const row = createElement('article', 'workspace-row');
                const statusLabel = Number(review.is_visible) === 1 ? 'Gizle' : 'Yayınla';
                const statusValue = Number(review.is_visible) === 1 ? 'false' : 'true';
                row.append(
                    createElement('strong', '', `${review.title} · ${review.username} · ${review.rating}/5`),
                    createElement('span', '', review.feedback)
                );
                const button = createElement('button', 'button button-secondary moderation-action', statusLabel);
                button.type = 'button';
                button.dataset.adminAction = 'moderate-review';
                button.dataset.recordId = String(review.id);
                button.dataset.visible = statusValue;
                row.appendChild(button);
                reviewList.appendChild(row);
            });
        } catch (error) {
            showToast(`Yönetici listeleri yüklenemedi: ${error.message}`);
        }
    }

    function renderAccountState() {
        const label = elements.accountTrigger.querySelector('.account-trigger-label');
        label.textContent = session.loggedIn ? 'Hesabım' : 'Giriş Yap / Kayıt Ol';
        elements.accountTrigger.setAttribute(
            'aria-label',
            session.loggedIn ? `${session.displayName} hesabı` : 'Giriş yap veya kayıt ol'
        );
        elements.accountAuth.hidden = session.loggedIn;
        elements.accountSignedIn.hidden = !session.loggedIn;
        elements.accountDialog.querySelector('#account-title').textContent = session.loggedIn
            ? 'Hesabın'
            : activeAuthTab === 'login' ? 'Giriş Yap' : 'Kayıt Ol';
        const developer = session.loggedIn && session.role === 'Geliştirici';
        const administrator = session.loggedIn && session.role === 'Yönetici';
        const applicationButton = document.querySelector('#developer-application-button');
        applicationButton.hidden = !session.loggedIn || developer || administrator;
        elements.developerWorkspace.hidden = !developer;
        elements.adminWorkspace.hidden = !administrator;
        if (developer) {
            const verified = session.developerVerified === true;
            document.querySelector('#developer-status').textContent = verified
                ? 'Hesabınız doğrulandı. Yeni oyun gönderimleri yönetici onayına alınır.'
                : 'Başvurunuz yönetici doğrulamasını bekliyor.';
            document.querySelector('#developer-apply-button').hidden = verified;
            document.querySelector('#developer-game-form').hidden = !verified;
            document.querySelector('#developer-stock-form').hidden = !verified;
            document.querySelector('#developer-analytics-button').hidden = !verified;
            if (verified) loadDeveloperAnalytics();
        }
        if (session.loggedIn) {
            elements.accountSignedIn.querySelector('.account-name').textContent = session.displayName;
            elements.accountSignedIn.querySelector('.account-role').textContent = session.role;
            void loadMyKeys();
            if (administrator) loadAdminQueues();
        }
    }

    function setAuthTab(tabName, moveFocus = false) {
        if (!['login', 'register'].includes(tabName)) return;
        activeAuthTab = tabName;
        elements.authTabs.forEach((button) => {
            const selected = button.dataset.authTab === tabName;
            button.classList.toggle('is-selected', selected);
            button.setAttribute('aria-selected', String(selected));
            button.tabIndex = selected ? 0 : -1;
        });
        document.querySelector('#login-panel').hidden = tabName !== 'login';
        document.querySelector('#register-panel').hidden = tabName !== 'register';
        elements.accountError.hidden = true;
        elements.accountDialog.querySelector('#account-title').textContent = tabName === 'login' ? 'Giriş Yap' : 'Kayıt Ol';
        if (moveFocus) {
            (tabName === 'login' ? elements.loginEmail : elements.registerUsername).focus();
        }
    }

    function openAccount() {
        if (accountIsOpen) return;
        lastFocusedElement = document.activeElement;
        accountIsOpen = true;
        elements.accountBackdrop.hidden = false;
        elements.accountBackdrop.removeAttribute('aria-hidden');
        syncModalBodyLock();
        void elements.accountBackdrop.offsetWidth;
        elements.accountBackdrop.classList.add('is-open');
        if (session.loggedIn) {
            void loadMyKeys();
            refreshAccountSession();
            elements.accountSignedIn.querySelector('[data-sign-out]').focus();
        } else {
            elements[activeAuthTab === 'login' ? 'loginEmail' : 'registerUsername'].focus();
        }
    }

    function closeAccount() {
        if (!accountIsOpen) return;
        accountIsOpen = false;
        elements.accountBackdrop.classList.remove('is-open');
        syncModalBodyLock();
        window.setTimeout(() => {
            if (!accountIsOpen) elements.accountBackdrop.hidden = true;
        }, 220);
        if (lastFocusedElement instanceof HTMLElement && document.documentElement.contains(lastFocusedElement)) lastFocusedElement.focus();
        elements.accountBackdrop.setAttribute('aria-hidden', 'true');
    }

    function openDetails(gameId) {
        const game = games.find((item) => item.id === gameId);
        if (!game) return;
        activeDetailsGameId = game.id;

        const art = elements.detailsDialog.querySelector('.details-art');
        replaceChildren(art);
        const image = createElement('img');
        image.src = game.image || FALLBACK_IMAGE;
        image.alt = game.imageAlt;
        image.loading = 'lazy';
        image.decoding = 'async';
        attachImageFallback(image, FALLBACK_IMAGE, game.title);
        art.append(image);

        elements.detailsDialog.querySelector('.details-genre').textContent = game.genre;
        elements.detailsDialog.querySelector('#details-title').textContent = game.title;
        elements.detailsDialog.querySelector('.details-description').textContent = game.description;
        elements.detailsDialog.querySelector('.details-price').textContent = currency.format(game.price);
        elements.detailsDialog.querySelector('.minimum-requirements').textContent = 'Belirtilmedi.';
        elements.detailsDialog.querySelector('.recommended-requirements').textContent = 'Belirtilmedi.';
        elements.detailsDialog.querySelector('.review-count').textContent = '';
        replaceChildren(elements.detailsDialog.querySelector('.review-list'));
        const addButton = elements.detailsDialog.querySelector('[data-add-to-cart]');
        addButton.dataset.gameId = game.id;

        lastFocusedElement = document.activeElement;
        detailsIsOpen = true;
        elements.detailsBackdrop.hidden = false;
        elements.detailsBackdrop.removeAttribute('aria-hidden');
        syncModalBodyLock();
        void elements.detailsBackdrop.offsetWidth;
        elements.detailsBackdrop.classList.add('is-open');
        elements.detailsDialog.querySelector('[data-close-details]').focus();
        loadGameDetails(game.id);
    }

    function renderReviews(reviews) {
        const list = elements.detailsDialog.querySelector('.review-list');
        replaceChildren(list);
        if (!reviews.length) {
            list.appendChild(createElement('p', 'review-empty', 'Henüz değerlendirme yok.'));
            return;
        }
        reviews.forEach((review) => {
            const item = createElement('article', 'review-item');
            const heading = createElement('div', 'review-heading');
            heading.append(
                createElement('strong', '', review.username || 'Oyuncu'),
                createElement('span', 'rating', `${Number(review.rating)}/5`)
            );
            item.append(heading, createElement('p', '', review.feedback));
            list.appendChild(item);
        });
    }

    async function loadGameDetails(gameId) {
        try {
            const data = await apiRequest(`/games/${encodeURIComponent(gameId)}`);
            if (activeDetailsGameId !== gameId || !data.game) return;
            const game = data.game;
            elements.detailsDialog.querySelector('.minimum-requirements').textContent = game.minimumRequirements || 'Belirtilmedi.';
            elements.detailsDialog.querySelector('.recommended-requirements').textContent = game.recommendedRequirements || 'Belirtilmedi.';
            elements.detailsDialog.querySelector('.review-count').textContent = `(${Number(game.reviewCount || 0)})`;
            renderReviews(Array.isArray(game.reviews) ? game.reviews : []);
        } catch (error) {
            if (activeDetailsGameId === gameId) {
                console.warn(`[catalog] Game details could not be loaded: ${error.message}`);
            }
        }
    }

    function closeDetails() {
        if (!detailsIsOpen) return;
        detailsIsOpen = false;
        activeDetailsGameId = '';
        elements.detailsBackdrop.classList.remove('is-open');
        syncModalBodyLock();
        window.setTimeout(() => {
            if (!detailsIsOpen) elements.detailsBackdrop.hidden = true;
        }, 220);
        if (lastFocusedElement instanceof HTMLElement && document.documentElement.contains(lastFocusedElement)) lastFocusedElement.focus();
        elements.detailsBackdrop.setAttribute('aria-hidden', 'true');
    }

    async function handleReviewSubmit(event) {
        event.preventDefault();
        if (!session.loggedIn || !session.token) {
            closeDetails();
            openAccount();
            showToast('Değerlendirme göndermek için giriş yapmalısın.');
            return;
        }
        if (!activeDetailsGameId || !formIsValid(elements.reviewForm)) return;
        const formData = new FormData(elements.reviewForm);
        try {
            await apiRequest(`/games/${encodeURIComponent(activeDetailsGameId)}/reviews`, {
                method: 'POST',
                body: JSON.stringify({
                    rating: Number(formData.get('rating')),
                    feedback: String(formData.get('feedback') || '').trim()
                })
            });
            elements.reviewForm.reset();
            await loadGameDetails(activeDetailsGameId);
            showToast('Değerlendirmen yayınlandı.');
        } catch (error) {
            showToast(error.message || 'Değerlendirme gönderilemedi.');
        }
    }

    async function handleAuthSubmit(event) {
        event.preventDefault();
        elements.accountError.hidden = true;
        const form = event.currentTarget;
        if (!(form instanceof HTMLFormElement) || !formIsValid(form)) return;

        const formData = new FormData(form);
        const email = String(formData.get('email') || '').trim().toLowerCase();
        const password = String(formData.get('password') || '');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) {
            elements.accountError.textContent = 'Geçerli bir e-posta adresi ve en az 8 karakterli şifre gir.';
            elements.accountError.hidden = false;
            return;
        }

        const submitBtn = form.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;

        try {
            if (form === elements.loginForm) {
                session = await authService.login({ email, password });
            } else {
                const username = String(formData.get('username') || '').trim();
                const role = String(formData.get('role') || 'Oyuncu');
                if (username.length < 2 || !['Oyuncu', 'Geliştirici'].includes(role)) {
                    throw new Error('Kullanıcı adı ve geçerli hesap türü gir.');
                }
                session = await authService.register({ username, email, password, role });
            }

            elements.loginPassword.value = '';
            elements.registerPassword.value = '';
            persistSession();
            renderAccountState();
            elements.accountSignedIn.querySelector('[data-sign-out]').focus();
            showToast(`Hoş geldin, ${session.displayName}!`);
        } catch (err) {
            elements.accountError.textContent = err.message || 'Oturum açılamadı.';
            elements.accountError.hidden = false;
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    }

    async function handleCheckout() {
        if (cart.length === 0) {
            showToast('Sepetin boş.');
            return;
        }
        if (!session.loggedIn || !session.token) {
            closeCart();
            openAccount();
            showToast('Oyun anahtarlarını almak için önce giriş yapmalısın.');
            return;
        }

        elements.checkoutButton.disabled = true;
        try {
            if (!checkoutIdempotencyKey) {
                checkoutIdempotencyKey = `web-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            }
            const payload = {
                items: cart.map((item) => ({
                    gameId: item.gameId,
                    quantity: item.quantity
                })),
                amount: cart.reduce((total, item) => total + item.price * item.quantity, 0),
                currency: 'TRY'
            };
            const result = await apiRequest('/orders/checkout', {
                method: 'POST',
                headers: { 'Idempotency-Key': checkoutIdempotencyKey },
                body: JSON.stringify(payload)
            });

            checkoutIdempotencyKey = '';
            if (result.redirectUrl) {
                window.location.href = result.redirectUrl;
                return;
            }
            cart = [];
            persistCart();
            renderCart();
            closeCart();
            openAccount();
            const keyCount = result.keys && result.keys.length ? result.keys.length : 1;
            showToast(`${keyCount} adet oyun anahtarın hazır!`);
        } catch (err) {
            if (err.status) checkoutIdempotencyKey = '';
            showToast(err.message || 'Satın alma tamamlanamadı.');
        } finally {
            elements.checkoutButton.disabled = false;
        }
    }

    async function handleDeveloperApplication() {
        try {
            await apiRequest('/developer/apply', { method: 'POST', body: '{}' });
            session.role = 'Geliştirici';
            session.developerVerified = false;
            persistSession();
            renderAccountState();
            showToast('Geliştirici başvurunuz yönetici onayına gönderildi.');
        } catch (error) {
            showToast(error.message || 'Başvuru gönderilemedi.');
        }
    }

    async function handleDeveloperGameSubmit(event) {
        event.preventDefault();
        const form = event.currentTarget;
        if (!formIsValid(form)) return;
        const data = new FormData(form);
        const submit = form.querySelector('button[type="submit"]');
        submit.disabled = true;
        try {
            const result = await apiRequest('/developer/games', {
                method: 'POST',
                body: JSON.stringify({
                    title: String(data.get('title') || '').trim(),
                    genre: String(data.get('genre') || '').trim(),
                    category: String(data.get('category') || ''),
                    price: Number(data.get('price')),
                    imageUrl: String(data.get('imageUrl') || '').trim(),
                    description: String(data.get('description') || '').trim(),
                    minimumRequirements: String(data.get('minimumRequirements') || '').trim(),
                    recommendedRequirements: String(data.get('recommendedRequirements') || '').trim()
                })
            });
            form.reset();
            document.querySelector('#developer-stock-game').value = result.slug;
            showToast(result.message);
            loadDeveloperAnalytics();
        } catch (error) {
            showToast(error.message || 'Oyun gönderilemedi.');
        } finally {
            submit.disabled = false;
        }
    }

    async function handleDeveloperStockSubmit(event) {
        event.preventDefault();
        const form = event.currentTarget;
        if (!formIsValid(form)) return;
        const data = new FormData(form);
        const gameId = String(data.get('gameId') || '').trim();
        const keys = String(data.get('keys') || '').split(/\r?\n/).map((key) => key.trim()).filter(Boolean);
        if (!keys.length) {
            showToast('En az bir oyun anahtarı gir.');
            return;
        }
        try {
            const result = await apiRequest(`/developer/games/${encodeURIComponent(gameId)}/keys`, {
                method: 'POST',
                body: JSON.stringify({ keys })
            });
            document.querySelector('#developer-stock-keys').value = '';
            showToast(result.message);
            loadDeveloperAnalytics();
        } catch (error) {
            showToast(error.message || 'Stok güncellenemedi.');
        }
    }

    async function handleAdminAction(button) {
        const id = encodeURIComponent(button.dataset.recordId || '');
        const action = button.dataset.adminAction;
        let endpoint = '';
        let body = {};
        if (action === 'verify-developer') {
            endpoint = `/admin/developers/${id}/verification`;
            body = { verified: true };
        } else if (action === 'approve-game') {
            endpoint = `/admin/games/${id}/approval`;
            body = { approved: true };
        } else if (action === 'moderate-review') {
            endpoint = `/admin/reviews/${id}/moderation`;
            body = { visible: button.dataset.visible === 'true' };
        }
        if (!endpoint) return;
        button.disabled = true;
        try {
            const result = await apiRequest(endpoint, { method: 'PATCH', body: JSON.stringify(body) });
            showToast(result.message);
            await loadAdminQueues();
        } catch (error) {
            showToast(error.message || 'Yönetici işlemi tamamlanamadı.');
            button.disabled = false;
        }
    }

    function queryParameter(name) {
        const match = String(window.location.search || '').match(new RegExp(`[?&]${name}=([^&]*)`));
        if (!match) return '';
        try {
            return decodeURIComponent(match[1].replace(/\+/g, ' '));
        } catch (error) {
            return '';
        }
    }

    async function handlePaymentReturn() {
        const result = queryParameter('payment');
        if (result === 'cancelled') {
            showToast('Ödeme tamamlanmadı; sepetinizdeki oyunlar korunuyor.');
            return;
        }
        if (result !== 'success') return;
        const sessionId = queryParameter('session_id');
        if (!session.loggedIn || !session.token) {
            showToast('Ödeme durumunu görmek için hesabınıza giriş yapın.');
            openAccount();
            return;
        }
        if (!sessionId) {
            showToast('Ödeme sonucu doğrulanamadı. Hesap kitaplığınızı yenileyin.');
            return;
        }
        try {
            const payment = await apiRequest(`/orders/payment-status?session_id=${encodeURIComponent(sessionId)}`);
            if (payment.status === 'paid') {
                cart = [];
                checkoutIdempotencyKey = '';
                persistCart();
                renderCart();
                renderAccountState();
                showToast('Ödeme onaylandı; oyun anahtarlarınız hesabınıza eklendi.');
            } else if (payment.status === 'pending') {
                showToast('Ödeme sağlayıcısının onayı bekleniyor. Hesabım bölümünü biraz sonra yenileyin.');
            } else {
                showToast('Ödeme tamamlanmadı; sepetinizdeki oyunlar korunuyor.');
            }
        } catch (error) {
            showToast(error.message || 'Ödeme durumu alınamadı.');
        }
    }

    function signOut() {
        session = authService.logout();
        persistSession();
        renderAccountState();
        setAuthTab('login');
        elements.loginEmail.focus();
        showToast('Oturum kapatıldı.');
    }

    function trapDrawerFocus(event) {
        const activeDialog = cartIsOpen
            ? elements.cartPanel
            : accountIsOpen
                ? elements.accountDialog
                : detailsIsOpen
                    ? elements.detailsDialog
                    : null;

        if (
            accountIsOpen &&
            event.target instanceof HTMLButtonElement &&
            event.target.hasAttribute('data-auth-tab') &&
            ['ArrowLeft', 'ArrowRight'].includes(event.key)
        ) {
            event.preventDefault();
            setAuthTab(event.key === 'ArrowRight' ? 'register' : 'login', true);
            return;
        }

        if (event.key === 'Escape' && activeDialog) {
            if (cartIsOpen) closeCart();
            else if (accountIsOpen) closeAccount();
            else closeDetails();
            return;
        }

        if (event.key === 'Tab' && activeDialog) {
            const focusable = Array.prototype.slice.call(activeDialog.querySelectorAll(
                'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )).filter((element) => !element.closest('[hidden]'));
            const first = focusable[0];
            const last = focusable[focusable.length - 1];

            if (!first || !last) {
                event.preventDefault();
            } else if (!activeDialog.contains(document.activeElement)) {
                event.preventDefault();
                (event.shiftKey ? last : first).focus();
            } else if (event.shiftKey && (document.activeElement === first || document.activeElement === activeDialog)) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        }

        if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
            const target = event.target;
            if (activeDialog) return;
            if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
            event.preventDefault();
            elements.searchInput.focus();
        }
    }

    function handleDocumentClick(event) {
        if (!(event.target instanceof Element)) return;

        const moderationButton = event.target.closest('[data-admin-action]');
        if (moderationButton) {
            handleAdminAction(moderationButton);
            return;
        }

        if (event.target.closest('#developer-application-button, #developer-apply-button')) {
            handleDeveloperApplication();
            return;
        }

        if (event.target.closest('#developer-analytics-button')) {
            loadDeveloperAnalytics();
            return;
        }

        if (event.target.closest('#admin-refresh-button')) {
            loadAdminQueues();
            return;
        }

        const addButton = event.target.closest('[data-add-to-cart]');
        if (addButton) {
            if (detailsIsOpen) closeDetails();
            addGameToCart(addButton.dataset.gameId);
            return;
        }

        const detailsButton = event.target.closest('[data-game-details]');
        if (detailsButton) {
            openDetails(detailsButton.dataset.gameDetails);
            return;
        }

        const quantityButton = event.target.closest('[data-quantity-change]');
        if (quantityButton) {
            changeCartQuantity(Number(quantityButton.dataset.cartIndex), Number(quantityButton.dataset.quantityChange));
            return;
        }

        const removeButton = event.target.closest('[data-remove-item]');
        if (removeButton) {
            removeCartItem(Number(removeButton.dataset.removeItem));
            return;
        }

        if (event.target.closest('[data-open-cart]')) {
            openCart();
            return;
        }

        if (event.target.closest('[data-open-account]')) {
            openAccount();
            return;
        }

        if (event.target.closest('[data-close-cart]') || event.target === elements.cartBackdrop) {
            closeCart();
            return;
        }

        if (event.target.closest('[data-close-account]') || event.target === elements.accountBackdrop) {
            closeAccount();
            return;
        }

        if (event.target.closest('[data-close-details]') || event.target === elements.detailsBackdrop) {
            closeDetails();
            return;
        }

        if (event.target.closest('[data-sign-out]')) {
            signOut();
            return;
        }

        if (event.target.closest('[data-reset-catalog]')) {
            elements.searchInput.value = '';
            activeFilter = 'all';
            elements.filterButtons.forEach((button) => {
                const selected = button.dataset.filter === activeFilter;
                button.classList.toggle('is-selected', selected);
                button.setAttribute('aria-pressed', String(selected));
            });
            applyFilters();
            elements.searchInput.focus();
        }
    }

    function handleStorageChange(event) {
        if (event.key === CART_STORAGE_KEY || event.key === null) {
            cart = loadStoredCart();
            renderCart();
        }
        if (event.key === SESSION_STORAGE_KEY || event.key === null) {
            session = loadStoredSession();
            renderAccountState();
        }
    }

    function bindEvents() {
        document.addEventListener('click', handleDocumentClick);
        document.addEventListener('keydown', trapDrawerFocus);
        window.addEventListener('storage', handleStorageChange);
        elements.cartBackdrop.addEventListener('transitionend', onDrawerTransitionEnd);
        elements.searchInput.addEventListener('input', () => applyFilters());
        elements.loginForm.addEventListener('submit', handleAuthSubmit);
        elements.registerForm.addEventListener('submit', handleAuthSubmit);
        elements.reviewForm.addEventListener('submit', handleReviewSubmit);
        document.querySelector('#developer-game-form').addEventListener('submit', handleDeveloperGameSubmit);
        document.querySelector('#developer-stock-form').addEventListener('submit', handleDeveloperStockSubmit);
        elements.authTabs.forEach((button) => {
            button.addEventListener('click', () => setAuthTab(button.dataset.authTab));
        });
        elements.checkoutButton.addEventListener('click', handleCheckout);
        const heroImage = document.querySelector('.hero-art > img');
        if (heroImage) attachImageFallback(heroImage, 'https://images.unsplash.com/photo-1511512578047-dfb367046420?auto=format&fit=crop&w=1400&q=85', 'Karanlık bir salonda sıralı arcade makineleri');

        elements.filterButtons.forEach((button) => {
            button.addEventListener('click', () => {
                activeFilter = button.dataset.filter;
                elements.filterButtons.forEach((filterButton) => {
                    const selected = filterButton === button;
                    filterButton.classList.toggle('is-selected', selected);
                    filterButton.setAttribute('aria-pressed', String(selected));
                });
                applyFilters();
            });
        });
    }

    function start() {
        const requiredElements = [
            elements.indieGrid,
            elements.popularGrid,
            elements.searchInput,
            elements.emptySearch,
            elements.catalogStatus,
            elements.cartBackdrop,
            elements.cartPanel,
            elements.cartItems,
            elements.cartCount,
            elements.cartTotal,
            elements.checkoutButton,
            elements.toast,
            elements.accountTrigger,
            elements.accountBackdrop,
            elements.accountDialog,
            elements.accountAuth,
            elements.loginForm,
            elements.loginEmail,
            elements.loginPassword,
            elements.registerForm,
            elements.registerUsername,
            elements.registerEmail,
            elements.registerPassword,
            elements.registerRole,
            elements.accountError,
            elements.accountSignedIn,
            elements.detailsBackdrop,
            elements.detailsDialog
        ];

        if (requiredElements.some((element) => !element) || elements.authTabs.length !== 2) {
            throw new Error('Mağaza başlatılamadı: gerekli HTML bileşenleri bulunamadı.');
        }

        replaceChildren(elements.indieGrid);
        replaceChildren(elements.popularGrid);
        bindEvents();
        renderCart();
        setAuthTab(activeAuthTab);
        renderAccountState();
        handlePaymentReturn();
        void loadGames();
    }

    start();
})();
