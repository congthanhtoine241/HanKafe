// QUẢN LÝ DỮ LIỆU LOCALSTORAGE
function initData() {
    let currentKho = JSON.parse(localStorage.getItem('POS_KHO')) || {};
    let isUpdated = false;

    KHO_MAC_DINH.forEach(item => {
        if (!currentKho[item.id]) {
            currentKho[item.id] = { ...item };
            isUpdated = true;
        } else {
            // Cập nhật lại name và unit nếu có thay đổi trong code
            if (currentKho[item.id].name !== item.name || currentKho[item.id].unit !== item.unit) {
                currentKho[item.id].name = item.name;
                currentKho[item.id].unit = item.unit;
                isUpdated = true;
            }
        }
    });

    if (isUpdated || !localStorage.getItem('POS_KHO')) {
        localStorage.setItem('POS_KHO', JSON.stringify(currentKho));
    }

    let baocao = JSON.parse(localStorage.getItem('POS_BAOCAO'));
    if (!baocao) {
        baocao = { tongThu: 0, tongLy: 0, tongChi: 0, chiTietBan: {}, orders: [], migratedGross: true };
        localStorage.setItem('POS_BAOCAO', JSON.stringify(baocao));
    } else {
        if (!baocao.chiTietBan) baocao.chiTietBan = {};
        if (!baocao.orders) baocao.orders = [];
        if (typeof baocao.tongChi === 'undefined') {
            let sumChi = 0;
            baocao.orders.forEach(o => {
                if (o.isExpense) sumChi += o.total;
            });
            baocao.tongChi = sumChi;
        }

        if (!baocao.migratedGross) {
            baocao.tongThu += (baocao.tongChi || 0);
            baocao.migratedGross = true;
        }

        localStorage.setItem('POS_BAOCAO', JSON.stringify(baocao));
    }
}
initData();

// QUẢN LÝ LỊCH SỬ DOANH THU
class RevenueHistory {
    constructor() {
        this.storageKey = 'POS_REVENUE_HISTORY';
        this.init();
        this.checkMonthlyReset();
    }

    getPeriod(dateObj) {
        let y = dateObj.getFullYear();
        let m = dateObj.getMonth();
        // Nếu là ngày 1 và giờ < 1, nó vẫn thuộc chu kỳ của tháng trước (chưa tới 1h sáng)
        if (dateObj.getDate() === 1 && dateObj.getHours() < 1) {
            m -= 1;
            if (m < 0) {
                m = 11;
                y -= 1;
            }
        }
        return { y, m };
    }

    init() {
        const data = JSON.parse(localStorage.getItem(this.storageKey));
        if (!data) {
            const currentPeriod = this.getPeriod(new Date());
            this.data = {
                lastResetMonth: currentPeriod.m,
                lastResetYear: currentPeriod.y,
                dailyRecords: {},
                migratedGross: true
            };
            this.save();
        } else {
            this.data = data;
            if (this.data.lastResetYear === undefined) {
                this.data.lastResetYear = new Date().getFullYear();
            }
            if (!this.data.migratedGross) {
                for (let date in this.data.dailyRecords) {
                    let record = this.data.dailyRecords[date];
                    if (record.tongChi) {
                        record.tongThu += record.tongChi;
                    }
                }
                this.data.migratedGross = true;
                this.save();
            }
        }
    }

    save() {
        localStorage.setItem(this.storageKey, JSON.stringify(this.data));
    }

    checkMonthlyReset(isAutoCheck = false) {
        const now = new Date();
        const currentPeriod = this.getPeriod(now);

        // Nếu chu kỳ hiện tại khác với chu kỳ đã lưu
        if (this.data.lastResetYear !== currentPeriod.y || this.data.lastResetMonth !== currentPeriod.m) {
            this.data.dailyRecords = {}; // Xoá dữ liệu cũ
            this.data.lastResetMonth = currentPeriod.m;
            this.data.lastResetYear = currentPeriod.y;
            this.save();

            // Reset cả báo cáo ca hiện tại
            let baocao = { tongThu: 0, tongLy: 0, tongChi: 0, chiTietBan: {}, orders: [], migratedGross: true };
            localStorage.setItem('POS_BAOCAO', JSON.stringify(baocao));

            console.log('Đã tự động reset dữ liệu tháng mới!');
            if (isAutoCheck) {
                if (typeof renderInventory === 'function') {
                    renderInventory();
                }
                alert('Đã tự động reset dữ liệu cho tháng mới!');
            }
        }
    }

    addShiftData(reportData) {
        const now = new Date();
        const todayStr = String(now.getDate()).padStart(2, '0') + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getFullYear()).padStart(4, '0'); // YYYY-MM-DD local time

        if (!this.data.dailyRecords[todayStr]) {
            this.data.dailyRecords[todayStr] = {
                tongThu: 0,
                tongThuTienMat: 0,
                tongThuChuyenKhoan: 0,
                tongNo: 0,
                tongLy: 0,
                tongChi: 0,
                chotCaCount: 0
            };
        }

        let record = this.data.dailyRecords[todayStr];
        record.tongThu += (reportData.tongThu || 0);
        record.tongThuTienMat += (reportData.tongTienMat || reportData.tongThuTienMat || 0);
        record.tongThuChuyenKhoan += (reportData.tongChuyenKhoan || reportData.tongThuChuyenKhoan || 0);
        record.tongNo = (record.tongNo || 0) + (reportData.tongNo || 0);
        record.tongLy += (reportData.tongLy || 0);
        record.tongChi += (reportData.tongChi || 0);
        record.chotCaCount += 1;

        this.save();
    }

    getMonthlyTotal(currentReport) {
        let sum = {
            tongThu: (currentReport ? currentReport.tongThu : 0),
            tongThuTienMat: (currentReport ? (currentReport.tongTienMat || currentReport.tongThuTienMat || 0) : 0),
            tongThuChuyenKhoan: (currentReport ? (currentReport.tongChuyenKhoan || currentReport.tongThuChuyenKhoan || 0) : 0),
            tongNo: (currentReport ? (currentReport.tongNo || 0) : 0),
            tongLy: (currentReport ? currentReport.tongLy : 0),
            tongChi: (currentReport ? currentReport.tongChi : 0)
        };

        for (let date in this.data.dailyRecords) {
            let record = this.data.dailyRecords[date];
            sum.tongThu += (record.tongThu || 0);
            sum.tongThuTienMat += (record.tongThuTienMat || 0);
            sum.tongThuChuyenKhoan += (record.tongThuChuyenKhoan || 0);
            sum.tongNo += (record.tongNo || 0);
            sum.tongLy += (record.tongLy || 0);
            sum.tongChi += (record.tongChi || 0);
        }
        return sum;
    }

    clearMonthlyHistory() {
        const currentPeriod = this.getPeriod(new Date());
        this.data = {
            lastResetMonth: currentPeriod.m,
            lastResetYear: currentPeriod.y,
            dailyRecords: {},
            migratedGross: true
        };
        this.save();
    }
}

window.resetMonthlyReport = async function () {
    if (!confirm('Bạn có chắc chắn muốn XÓA TOÀN BỘ lịch sử Báo Cáo Tháng hiện tại về 0đ không? Hành động này không thể hoàn tác!')) {
        return;
    }
    revenueHistory.clearMonthlyHistory();

    if (confirm('Bạn có muốn xóa luôn dữ liệu của Ca Hiện Tại về 0đ để toàn bộ Báo Cáo Tháng hiển thị tròn 0đ không?')) {
        const report = JSON.parse(localStorage.getItem('POS_BAOCAO')) || {};
        const oldOrders = Array.isArray(report.orders) ? [...report.orders] : [];
        localStorage.setItem('POS_BAOCAO', JSON.stringify({
            tongThu: 0,
            tongTienMat: 0,
            tongChuyenKhoan: 0,
            tongNo: 0,
            tongLy: 0,
            tongChi: 0,
            chiTietBan: {},
            orders: []
        }));
        if (typeof markShiftClosedNow === 'function') {
            await markShiftClosedNow(oldOrders);
        }
    } else if (typeof window.syncRevenueHistoryToCloud === 'function') {
        await window.syncRevenueHistoryToCloud();
    }

    renderInventory();
    if (typeof showToast === 'function') {
        showToast('Đã xóa dữ liệu Báo Cáo Tháng!');
    } else {
        alert('Đã xóa dữ liệu Báo Cáo Tháng!');
    }
};

// HELPER ESCAPE HTML AN TOÀN CHỐNG XSS & VỠ GIAO DIỆN
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// HELPER PARSE NGÀY DD-MM-YYYY SANG TIMESTAMP ĐỂ SORT CHÍNH XÁC
function parseVNDateKey(dateStr) {
    if (!dateStr) return 0;
    const parts = String(dateStr).split('-');
    if (parts.length === 3) {
        // DD-MM-YYYY -> YYYY-MM-DD
        const d = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10) - 1;
        const y = parseInt(parts[2], 10);
        return new Date(y, m, d).getTime();
    }
    const t = new Date(dateStr).getTime();
    return isNaN(t) ? 0 : t;
}
const revenueHistory = new RevenueHistory();

// Tự động kiểm tra reset mỗi phút
setInterval(() => {
    revenueHistory.checkMonthlyReset(true);
}, 60000);

// STATE
let khoHienTai = JSON.parse(localStorage.getItem('POS_KHO'));
let khoAo = JSON.parse(JSON.stringify(khoHienTai));

let currentMenu = JSON.parse(localStorage.getItem('POS_MENU'));
if (!currentMenu) {
    currentMenu = JSON.parse(JSON.stringify(MENU));
    localStorage.setItem('POS_MENU', JSON.stringify(currentMenu));
} else {
    // Sync missing items from MENU to currentMenu
    let isMenuUpdated = false;
    MENU.forEach(defaultItem => {
        let existing = currentMenu.find(m => m.id === defaultItem.id);
        if (!existing) {
            currentMenu.push(JSON.parse(JSON.stringify(defaultItem)));
            isMenuUpdated = true;
        } else if (existing.category !== defaultItem.category) {
            existing.category = defaultItem.category;
            isMenuUpdated = true;
        }
    });
    if (isMenuUpdated) {
        localStorage.setItem('POS_MENU', JSON.stringify(currentMenu));
    }
}

let gioHang = [];
let currentCategory = 'Cà phê';

const menuGrid = document.getElementById('menu-grid');
const categoriesContainer = document.querySelector('.menu-categories');
const cartCount = document.getElementById('cart-count');
const cartItemsContainer = document.getElementById('cart-items');
const cartTotalEl = document.getElementById('cart-total');
const cartDrawer = document.getElementById('cart-drawer');
const cartOverlay = document.getElementById('cart-overlay');
const miniCartBar = document.getElementById('mini-cart-bar');
const discountInput = document.getElementById('discount-input');

// TÍNH TOÁN KHO ẢO
function getIngredientName(id) {
    if (khoHienTai[id]) return khoHienTai[id].name;
    return id;
}
function getIngredientUnit(id) {
    if (khoHienTai[id]) return khoHienTai[id].unit;
    return '';
}

function calcMaxCups(recipeObj) {
    if (!recipeObj || Object.keys(recipeObj).length === 0) return 0;
    let minCups = Infinity;
    for (let id in recipeObj) {
        let needed = recipeObj[id];
        let available = khoAo[id] ? khoAo[id].stock : 0;
        let cups = Math.floor(available / needed);
        if (cups < minCups) minCups = cups;
    }
    return minCups === Infinity ? 0 : minCups;
}

// Map category name -> CSS class suffix
const CAT_CLASS_MAP = {
    'Cà phê':   'cf',
    'Cacao':    'cacao',
    'Matcha':   'matcha',
    'Khoai môn':'khoaimon',
    'Trà sữa':  'trasua',
    'Tea':      'tea',
};

// Map category name -> price label icons
const CAT_ICON_MAP = {
    'Cà phê':   '☕',
    'Cacao':    '🍫',
    'Matcha':   '🍵',
    'Khoai môn':'🍠',
    'Trà sữa':  '🧋',
    'Tea':      '🍹',
};

// RENDER MENU
function renderCategories() {
    const cats = [...new Set(currentMenu.map(m => m.category))];
    categoriesContainer.innerHTML = '';
    cats.forEach(cat => {
        const btn = document.createElement('button');
        btn.className = `cat-btn ${cat === currentCategory ? 'active' : ''}`;
        const icon = CAT_ICON_MAP[cat] || '';
        btn.textContent = icon ? `${icon} ${cat}` : cat;
        btn.onclick = () => {
            document.querySelectorAll('.cat-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentCategory = cat;
            renderMenu();
        };
        categoriesContainer.appendChild(btn);
    });
}

function renderMenu() {
    menuGrid.innerHTML = '';
    const items = currentMenu.filter(m => m.category === currentCategory);
    const catClass = CAT_CLASS_MAP[currentCategory] || '';

    items.forEach(item => {
        let maxM = 0;
        let maxL = 0;
        if (item.price.M) {
            maxM = calcMaxCups(item.congThuc && item.congThuc.M ? item.congThuc.M : null);
        }
        if (item.price.L) {
            maxL = calcMaxCups(item.congThuc && item.congThuc.L ? item.congThuc.L : null);
        }

        // Vì Size M và Size L dùng chung nguyên liệu cốt nên số ly tối đa thực tế pha được là max(maxM, maxL)
        let totalAvail = Math.max(maxM, maxL);
        const isDisabled = !!item.disabled;
        const outOfStock = totalAvail <= 0 || isDisabled;

        // Build price label: "M: 15k · L: 20k"
        const priceLabel = [
            item.price.M ? `M: ${(item.price.M/1000).toFixed(0)}k` : '',
            item.price.L ? `L: ${(item.price.L/1000).toFixed(0)}k` : '',
        ].filter(Boolean).join(' · ');

        const stockHtml = isDisabled
            ? `<span class="badge-disabled">Tạm ngưng</span>`
            : `Còn: ${totalAvail} ly`;

        const el = document.createElement('div');
        el.className = `menu-item ${catClass ? 'cat-' + catClass : ''} ${outOfStock ? 'out-of-stock' : ''} ${isDisabled ? 'item-disabled' : ''}`;
        el.innerHTML = `
            <div class="item-icon-bubble">${escapeHtml(item.icon)}</div>
            <div class="item-name">${escapeHtml(item.name)}</div>
            <div class="item-price-pill">${priceLabel}</div>
            <div class="item-stock">${stockHtml}</div>
            <div class="item-actions">
                ${item.price.M ? `<button class="btn-size" ${maxM <= 0 || isDisabled ? 'disabled' : ''} onclick="handleMenuClick('${item.id}', 'M', event)">M</button>` : ''}
                ${item.price.L ? `<button class="btn-size" ${maxL <= 0 || isDisabled ? 'disabled' : ''} onclick="handleMenuClick('${item.id}', 'L', event)">L</button>` : ''}
            </div>
        `;
        menuGrid.appendChild(el);
    });
}

// XỬ LÝ CLICK MÓN
let tempSelectedItem = null;

window.handleMenuClick = function (itemId, size, event) {
    const item = currentMenu.find(m => m.id === itemId);
    const sourceEl = event ? (event.currentTarget || event.target) : null;
    tempSelectedItem = { item, size, sourceEl };
    openAddonModal(item, size);
};

// MODAL & ADDONS
const addonModal = document.getElementById('addon-modal');
const closeBtn = document.getElementById('close-modal-btn');
const milkGroup = document.getElementById('milk-options');
const matchaGroup = document.getElementById('matcha-options');
const milkRadios = document.getElementById('milk-radio-group');
const matchaRadios = document.getElementById('matcha-radio-group');
const toppingCheckboxes = document.getElementById('topping-checkbox-group');

function openAddonModal(item, size) {
    document.getElementById('modal-drink-name').textContent = `${item.name} (Size ${size})`;

    milkRadios.innerHTML = '';
    matchaRadios.innerHTML = '';
    toppingCheckboxes.innerHTML = '';
    milkGroup.classList.add('hidden');
    matchaGroup.classList.add('hidden');

    // Reset ghi chú món
    const noteInput = document.getElementById('modal-item-note');
    if (noteInput) {
        noteInput.value = '';
    }
    document.querySelectorAll('.quick-note-btn').forEach(btn => btn.classList.remove('active'));

    if (item.hasAddonSua) {
        milkGroup.classList.remove('hidden');
        milkRadios.innerHTML = `
            <label class="radio-item">
                <div><input type="radio" name="milk" value="mac_dinh" checked> Mặc định (Mlekovita)</div>
                <span>+0đ</span>
            </label>
            <label class="radio-item">
                <div><input type="radio" name="milk" value="doi_sua"> Đổi sữa Oatside</div>
                <span>+5.000đ</span>
            </label>
        `;
    }

    if (item.hasAddonMatcha) {
        matchaGroup.classList.remove('hidden');
        matchaRadios.innerHTML = `
            <label class="radio-item">
                <div><input type="radio" name="matcha" value="mac_dinh" checked> Mặc định (Matcha Đài)</div>
                <span>+0đ</span>
            </label>
            <label class="radio-item">
                <div><input type="radio" name="matcha" value="doi_matcha"> Đổi Matcha MK4</div>
                <span>+10.000đ</span>
            </label>
        `;
    }

    ADDONS.topping.forEach((top, idx) => {
        toppingCheckboxes.innerHTML += `
            <label class="checkbox-item">
                <div><input type="checkbox" name="topping" value="${idx}"> ${top.name}</div>
                <span>+5.000đ</span>
            </label>
        `;
    });

    addonModal.classList.add('active');
}

closeBtn.onclick = () => addonModal.classList.remove('active');

// QUICK NOTE TOGGLE FOR MODAL
window.toggleQuickNote = function (btn) {
    const tag = btn.dataset.note;
    const noteInput = document.getElementById('modal-item-note');
    if (!noteInput) return;

    btn.classList.toggle('active');

    let currentParts = noteInput.value
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

    const isNowActive = btn.classList.contains('active');
    if (isNowActive) {
        if (!currentParts.some(p => p.toLowerCase() === tag.toLowerCase())) {
            currentParts.push(tag);
        }
    } else {
        currentParts = currentParts.filter(p => p.toLowerCase() !== tag.toLowerCase());
    }

    noteInput.value = currentParts.join(', ');
};

const modalNoteInput = document.getElementById('modal-item-note');
if (modalNoteInput) {
    modalNoteInput.addEventListener('input', function () {
        const val = this.value.toLowerCase();
        document.querySelectorAll('.quick-note-btn').forEach(btn => {
            const tag = btn.dataset.note.toLowerCase();
            if (val.includes(tag)) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });
    });
}

document.getElementById('add-to-cart-modal-btn').onclick = () => {
    if (!tempSelectedItem) return;

    let addonSua = null;
    let addonMatcha = null;
    let toppings = [];

    if (tempSelectedItem.item.hasAddonSua) {
        const val = document.querySelector('input[name="milk"]:checked').value;
        if (val === 'doi_sua') addonSua = ADDONS.sua.doi_sua;
    }
    if (tempSelectedItem.item.hasAddonMatcha) {
        const val = document.querySelector('input[name="matcha"]:checked').value;
        if (val === 'doi_matcha') addonMatcha = ADDONS.matcha.doi_matcha;
    }

    const tChecked = document.querySelectorAll('input[name="topping"]:checked');
    tChecked.forEach(cb => {
        toppings.push(ADDONS.topping[cb.value]);
    });

    const addonsData = {
        sua: addonSua,
        matcha: addonMatcha,
        toppings: toppings
    };

    const noteInput = document.getElementById('modal-item-note');
    const itemNote = noteInput ? noteInput.value.trim() : '';

    addToCart(tempSelectedItem.item, tempSelectedItem.size, addonsData, tempSelectedItem.sourceEl, itemNote);
    addonModal.classList.remove('active');
};

// FLY-TO-CART & BUMP MICRO-INTERACTIONS
function triggerFlyToCart(sourceEl, iconText) {
    try {
        const rect = sourceEl.getBoundingClientRect();
        const cartEl = document.getElementById('mini-cart-bar');
        const cartRect = (cartEl && !cartEl.classList.contains('hidden')) 
            ? cartEl.getBoundingClientRect() 
            : { left: window.innerWidth / 2, top: window.innerHeight - 70 };

        const flyer = document.createElement('div');
        flyer.className = 'fly-particle';
        flyer.textContent = iconText || '☕';
        const startX = rect.left + rect.width / 2 - 17;
        const startY = rect.top + rect.height / 2 - 17;
        flyer.style.left = `${startX}px`;
        flyer.style.top = `${startY}px`;
        document.body.appendChild(flyer);

        void flyer.offsetWidth; // Force layout

        const targetX = cartRect.left + 24 - startX;
        const targetY = cartRect.top + 16 - startY;

        flyer.style.transform = `translate(${targetX}px, ${targetY}px) scale(0.35)`;
        flyer.style.opacity = '0.3';

        setTimeout(() => {
            flyer.remove();
            bumpMiniCart();
        }, 480);
    } catch (e) {
        bumpMiniCart();
    }
}

function bumpMiniCart() {
    const miniCart = document.getElementById('mini-cart-bar');
    const badge = document.getElementById('mini-cart-count');
    if (miniCart) {
        miniCart.classList.remove('bump');
        void miniCart.offsetWidth;
        miniCart.classList.add('bump');
    }
    if (badge) {
        badge.classList.remove('pop-anim');
        void badge.offsetWidth;
        badge.classList.add('pop-anim');
    }
}

// GIỎ HÀNG LOGIC
function calculateRealRecipe(item, size, addonsData) {
    let recipe = { ...item.congThuc[size] };
    if (addonsData.sua) {
        let amount = recipe['nl_sua_mlekovita'] || 0;
        if (amount > 0) {
            delete recipe['nl_sua_mlekovita'];
            recipe[addonsData.sua.id] = amount;
        }
    }
    if (addonsData.matcha) {
        let amount = recipe['nl_matcha_dai'] || 0;
        if (amount > 0) {
            delete recipe['nl_matcha_dai'];
            // Lượng Matcha MK4 sẽ bằng lượng Matcha Đài - 1
            recipe[addonsData.matcha.id] = Math.max(0, amount - 1);
        }
    }
    // Add Toppings
    if (addonsData.toppings && addonsData.toppings.length > 0) {
        addonsData.toppings.forEach(t => {
            recipe[t.id] = (recipe[t.id] || 0) + t.qty;
        });
    }
    return recipe;
}

function addToCart(item, size, addonsData, sourceEl, itemNote = '') {
    const realRecipe = calculateRealRecipe(item, size, addonsData);

    let max = calcMaxCups(realRecipe);
    if (max <= 0) {
        alert('Kho không đủ nguyên liệu cho tùy chọn này!');
        return;
    }

    let price = item.price[size];
    let addonText = [];
    if (addonsData.sua) { price += addonsData.sua.price; addonText.push(addonsData.sua.name); }
    if (addonsData.matcha) { price += addonsData.matcha.price; addonText.push(addonsData.matcha.name); }
    if (addonsData.toppings && addonsData.toppings.length > 0) {
        addonsData.toppings.forEach(t => {
            price += t.price;
            addonText.push(t.name);
        });
    }

    const trimmedNote = (itemNote || '').trim();
    const key = `${item.id}_${size}_${JSON.stringify(addonsData)}_${trimmedNote}`;

    const existingIndex = gioHang.findIndex(x => x.key === key);
    if (existingIndex > -1) {
        gioHang[existingIndex].qty += 1;
    } else {
        gioHang.push({
            key,
            item,
            size,
            addonsData,
            price,
            qty: 1,
            recipe: realRecipe,
            addonText: addonText.join(', '),
            note: trimmedNote
        });
    }

    updateVirtualStock();
    renderCart();
    showToast(`Đã thêm ${item.name} (Size ${size})`);
    if (sourceEl) {
        triggerFlyToCart(sourceEl, item.icon || '☕');
    } else {
        bumpMiniCart();
    }
}

function updateVirtualStock() {
    khoAo = JSON.parse(JSON.stringify(khoHienTai));

    gioHang.forEach(cartItem => {
        const recipe = cartItem.recipe;
        for (let nl in recipe) {
            if (khoAo[nl]) {
                khoAo[nl].stock -= (recipe[nl] * cartItem.qty);
            }
        }
    });

    renderMenu();
}

window.updateNote = function (index, value) {
    if (gioHang[index]) {
        gioHang[index].note = value;
        gioHang[index].key = `${gioHang[index].item.id}_${gioHang[index].size}_${JSON.stringify(gioHang[index].addonsData)}_${(value || '').trim()}`;
    }
};

window.changeQty = function (index, delta) {
    let newQty = gioHang[index].qty + delta;
    if (newQty <= 0) {
        gioHang.splice(index, 1);
    } else {
        if (delta > 0) {
            let max = calcMaxCups(gioHang[index].recipe);
            if (max <= 0) {
                alert('Kho không đủ nguyên liệu!');
                return;
            }
        }
        gioHang[index].qty = newQty;
    }
    updateVirtualStock();
    renderCart();
}

window.removeItem = function (index, btnEl) {
    const itemEl = btnEl ? btnEl.closest('.cart-item') : null;
    if (itemEl) {
        itemEl.classList.add('removing');
        setTimeout(() => {
            gioHang.splice(index, 1);
            updateVirtualStock();
            renderCart();
        }, 200);
    } else {
        gioHang.splice(index, 1);
        updateVirtualStock();
        renderCart();
    }
};

let currentCartFinalTotal = 0;
let currentCartOriginalTotal = 0;
let currentCartDiscountAmount = 0;
let currentCartDiscountText = '';

function renderCart() {
    cartItemsContainer.innerHTML = '';
    let totalQty = 0;
    let totalPrice = 0;

    gioHang.forEach((cItem, index) => {
        totalQty += cItem.qty;
        totalPrice += (cItem.price * cItem.qty);

        let recipeHtml = '';
        for (let id in cItem.recipe) {
            recipeHtml += `<div class="recipe-line"><span>${escapeHtml(getIngredientName(id))}</span> <span>${cItem.recipe[id]}${escapeHtml(getIngredientUnit(id))}</span></div>`;
        }

        const el = document.createElement('div');
        el.className = 'cart-item';
        el.innerHTML = `
            <div class="cart-item-header">
                <span class="cart-item-title">${escapeHtml(cItem.item.name)} <span class="cart-item-size">${escapeHtml(cItem.size)}</span></span>
                <span class="item-price">${(cItem.price * cItem.qty).toLocaleString('vi-VN')}đ</span>
            </div>
            ${cItem.addonText ? `<div class="cart-item-addons">+ ${escapeHtml(cItem.addonText)}</div>` : ''}
            <div class="cart-item-note-container">
                <input type="text" class="cart-item-note" placeholder="Ghi chú (ít đá, nhiều ngọt...)" value="${escapeHtml(cItem.note || '')}" oninput="updateNote(${index}, this.value)" onchange="updateNote(${index}, this.value)">
            </div>
            <div class="cart-item-controls">
                <div class="qty-control">
                    <button class="qty-btn" onclick="changeQty(${index}, -1)">-</button>
                    <span style="font-size:1.15rem; font-weight:bold; min-width: 22px; text-align:center;">${cItem.qty}</span>
                    <button class="qty-btn" onclick="changeQty(${index}, 1)">+</button>
                </div>
                <button class="delete-btn" onclick="removeItem(${index}, this)"><i class="fas fa-trash"></i></button>
            </div>
            <button class="accordion-btn" onclick="toggleAccordion(this)">
                Công thức (1 ly) <i class="fas fa-chevron-down"></i>
            </button>
            <div class="accordion-content">
                ${recipeHtml}
            </div>
        `;
        cartItemsContainer.appendChild(el);
    });

    // Discount (Chỉ chấp nhận số dương > 0 và làm tròn số nguyên VNĐ)
    let finalTotal = totalPrice;
    let discVal = discountInput.value.trim();
    let appliedDiscText = '';
    if (discVal.endsWith('%')) {
        let percent = parseFloat(discVal);
        if (!isNaN(percent) && percent > 0) {
            const clampedPercent = Math.min(100, percent);
            finalTotal = Math.round(totalPrice * (1 - clampedPercent / 100));
            appliedDiscText = `${clampedPercent}%`;
        }
    } else {
        let amt = parseFloat(discVal);
        if (!isNaN(amt) && amt > 0) {
            finalTotal = Math.round(totalPrice - amt);
            appliedDiscText = `${Math.round(amt).toLocaleString('vi-VN')}đ`;
        }
    }
    if (finalTotal < 0) finalTotal = 0;
    currentCartOriginalTotal = totalPrice;
    currentCartFinalTotal = finalTotal;
    currentCartDiscountAmount = Math.max(0, totalPrice - finalTotal);
    currentCartDiscountText = currentCartDiscountAmount > 0 ? appliedDiscText : '';

    cartTotalEl.textContent = `${finalTotal.toLocaleString('vi-VN')}đ`;
    cartCount.textContent = totalQty;

    // Update mini cart bar
    const miniCartCount = document.getElementById('mini-cart-count');
    const miniCartPreview = document.getElementById('mini-cart-preview');
    const miniCartTotal = document.getElementById('mini-cart-total');

    if (totalQty > 0) {
        miniCartBar.classList.remove('hidden');
        miniCartCount.textContent = totalQty;
        miniCartTotal.textContent = `${finalTotal.toLocaleString('vi-VN')}đ`;
        // Build preview: first 2 item names
        const previewNames = gioHang.slice(0, 2).map(i => i.item.name).join(', ');
        miniCartPreview.textContent = previewNames + (gioHang.length > 2 ? '...' : '');
    } else {
        miniCartBar.classList.add('hidden');
    }
}

window.toggleAccordion = function (btn) {
    const content = btn.nextElementSibling;
    content.classList.toggle('open');
    const icon = btn.querySelector('i');
    if (content.classList.contains('open')) {
        icon.classList.replace('fa-chevron-down', 'fa-chevron-up');
    } else {
        icon.classList.replace('fa-chevron-up', 'fa-chevron-down');
    }
}

document.getElementById('apply-discount-btn').onclick = renderCart;
discountInput.addEventListener('input', renderCart);

// CART UI TOGGLE — Bottom Sheet / Side Drawer
const cartToggleBtn = document.getElementById('mini-cart-bar');
const closeCartBtn = document.getElementById('close-cart-btn');

function openCart() {
    cartDrawer.classList.add('open');
    cartOverlay.classList.add('open');
    document.body.style.overflow = 'hidden';
}

function closeCart() {
    cartDrawer.classList.remove('open');
    cartOverlay.classList.remove('open');
    document.body.style.overflow = '';
}

cartToggleBtn.onclick = openCart;
closeCartBtn.onclick = closeCart;
cartOverlay.onclick = closeCart;

// THANH TOÁN
function handleCheckout() {
    if (gioHang.length === 0) return alert('Giỏ hàng trống!');

    let finalTotal = currentCartFinalTotal;
    const totalEl = document.getElementById('payment-modal-total');
    if (totalEl) totalEl.textContent = `${finalTotal.toLocaleString('vi-VN')}đ`;

    const modal = document.getElementById('payment-modal');
    if (modal) {
        modal.classList.add('active');
    } else {
        confirmPayment('Tiền mặt');
    }
}

window.closePaymentModal = function () {
    const modal = document.getElementById('payment-modal');
    if (modal) modal.classList.remove('active');
};

window.confirmPayment = function (paymentMethod = 'Tiền mặt') {
    closePaymentModal();
    if (gioHang.length === 0) return alert('Giỏ hàng trống!');

    khoHienTai = JSON.parse(JSON.stringify(khoAo));
    localStorage.setItem('POS_KHO', JSON.stringify(khoHienTai));

    const report = JSON.parse(localStorage.getItem('POS_BAOCAO')) || {
        tongThu: 0,
        tongLy: 0,
        tongChi: 0,
        tongTienMat: 0,
        tongChuyenKhoan: 0,
        tongNo: 0,
        chiTietBan: {},
        orders: [],
        migratedGross: true
    };

    let finalTotal = currentCartFinalTotal;
    let totalLy = gioHang.reduce((sum, item) => sum + item.qty, 0);

    report.tongThu += finalTotal;
    report.tongLy += totalLy;

    if (!report.tongTienMat) report.tongTienMat = 0;
    if (!report.tongChuyenKhoan) report.tongChuyenKhoan = 0;
    if (!report.tongNo) report.tongNo = 0;

    if (paymentMethod === 'Chuyển khoản') {
        report.tongChuyenKhoan += finalTotal;
    } else if (paymentMethod === 'Nợ') {
        report.tongNo += finalTotal;
    } else {
        report.tongTienMat += finalTotal;
    }

    if (!report.chiTietBan) report.chiTietBan = {};
    gioHang.forEach(item => {
        const key = window.buildSalesDetailKey
            ? window.buildSalesDetailKey(item)
            : `${item.item.name} - Size ${item.size}${item.addonText ? ` (+ ${item.addonText})` : ''}${item.note && item.note.trim() !== '' ? ` (Ghi chú: ${item.note.trim()})` : ''}`;
        if (!report.chiTietBan[key]) {
            report.chiTietBan[key] = 0;
        }
        report.chiTietBan[key] += item.qty;
    });

    const uniqueOrderId = (typeof window.generateUniqueId === 'function')
        ? window.generateUniqueId()
        : (Date.now() * 1000 + Math.floor(Math.random() * 1000));

    const orderObj = {
        id: uniqueOrderId,
        time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        total: finalTotal,
        originalTotal: currentCartOriginalTotal || finalTotal,
        discountAmount: currentCartDiscountAmount || 0,
        discountText: currentCartDiscountText || '',
        paymentMethod: paymentMethod,
        items: gioHang.map(i => ({ ...i }))
    };
    if (!report.orders) report.orders = [];
    report.orders.unshift(orderObj);
    if (report.orders.length > 1000) report.orders.pop();

    if (typeof addUnsyncedOrderId === 'function') {
        addUnsyncedOrderId(orderObj.id);
    }
    if (typeof markOrderLocallyTouched === 'function') {
        markOrderLocallyTouched(orderObj.id);
    }

    localStorage.setItem('POS_BAOCAO', JSON.stringify(report));

    // Đồng bộ Supabase Cloud (đẩy đơn trước rồi mới đẩy kho để tránh Realtime kho chạy đè trước khi đơn lên Cloud)
    (async () => {
        if (typeof syncOrderToCloud === 'function') {
            await syncOrderToCloud(orderObj);
        }
        if (typeof syncInventoryToCloud === 'function') {
            await syncInventoryToCloud(khoHienTai);
        }
    })();

    showToast(`Đã thanh toán (${paymentMethod})!`);

    // Reset
    gioHang = [];
    discountInput.value = '';
    closeCart();
    updateVirtualStock();
    renderCart();
    renderInventory();
};

document.getElementById('checkout-btn').onclick = () => handleCheckout();

function showToast(msg = 'Đã thêm vào giỏ hàng') {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.innerHTML = `<span style="color:#4ade80;font-size:1rem;font-weight:bold;">✓</span> <span>${msg}</span>`;
    toast.classList.remove('show');
    void toast.offsetWidth; // Force layout
    toast.classList.add('show');
    clearTimeout(window._toastTimer);
    window._toastTimer = setTimeout(() => {
        toast.classList.remove('show');
    }, 1800);
}

// TABS & INVENTORY LOGIC
document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));

        btn.classList.add('active');
        const targetTab = document.getElementById(btn.dataset.target);
        if (targetTab) {
            targetTab.classList.add('active');
        }

        if (btn.dataset.target === 'tab-inventory' || btn.dataset.target === 'tab-reports' || btn.dataset.target === 'tab-orders') {
            renderInventory();
            if (typeof pullCloudData === 'function') pullCloudData(true);
        }
        if (btn.dataset.target === 'tab-settings') {
            renderMenuManageCatFilter();
            renderMenuManagerList();
        }
    });
});

function renderInventory() {
    const report = JSON.parse(localStorage.getItem('POS_BAOCAO')) || {
        tongThu: 0,
        tongLy: 0,
        tongChi: 0,
        tongTienMat: 0,
        tongChuyenKhoan: 0,
        tongNo: 0,
        chiTietBan: {},
        orders: [],
        migratedGross: true
    };

    // Chi tiết phương thức thanh toán
    let cashTotal = report.tongTienMat || 0;
    let transferTotal = report.tongChuyenKhoan || 0;
    let debtTotal = report.tongNo || 0;

    // Fallback tính từ các đơn hàng nếu thuộc tính chưa có
    if (cashTotal === 0 && transferTotal === 0 && debtTotal === 0 && report.orders) {
        report.orders.forEach(o => {
            if (!o.isExpense) {
                if (o.paymentMethod === 'Chuyển khoản') transferTotal += (Number(o.total) || 0);
                else if (o.paymentMethod === 'Nợ') debtTotal += (Number(o.total) || 0);
                else cashTotal += (Number(o.total) || 0);
            }
        });
    }

    // Tổng Thực Nhận = Tổng Thu đã thanh toán (không tính Ghi nợ chưa thu) - Tiền Chi
    const tongThuVal = Number(report.tongThu) || 0;
    const tongChiVal = Number(report.tongChi) || 0;
    const tongLyVal = Number(report.tongLy) || 0;
    const netTotal = (tongThuVal - debtTotal) - tongChiVal;
    document.getElementById('total-net').textContent = `${netTotal.toLocaleString('vi-VN')}đ`;
    document.getElementById('total-revenue').textContent = `${tongThuVal.toLocaleString('vi-VN')}đ`;
    document.getElementById('total-expense').textContent = `${tongChiVal.toLocaleString('vi-VN')}đ`;
    document.getElementById('total-cups').textContent = tongLyVal;

    const cashEl = document.getElementById('total-cash');
    if (cashEl) cashEl.textContent = `${cashTotal.toLocaleString('vi-VN')}đ`;
    const transferEl = document.getElementById('total-transfer');
    if (transferEl) transferEl.textContent = `${transferTotal.toLocaleString('vi-VN')}đ`;
    const debtEl = document.getElementById('total-debt');
    if (debtEl) debtEl.textContent = `${debtTotal.toLocaleString('vi-VN')}đ`;

    // Cập nhật Báo Cáo Tháng 
    const monthStats = revenueHistory.getMonthlyTotal(report);
    const monthTotalEl = document.getElementById('month-total-revenue');
    if (monthTotalEl) {
        const monthNet = (monthStats.tongThu - (monthStats.tongNo || 0)) - (monthStats.tongChi || 0);
        document.getElementById('month-total-net').textContent = `${monthNet.toLocaleString('vi-VN')}đ`;
        monthTotalEl.textContent = `${monthStats.tongThu.toLocaleString('vi-VN')}đ`;
        document.getElementById('month-total-expense').textContent = `${(monthStats.tongChi || 0).toLocaleString('vi-VN')}đ`;
        document.getElementById('month-total-cups').textContent = monthStats.tongLy;

        const historyList = document.getElementById('monthly-history-list');
        historyList.innerHTML = '';
        const dailyRecords = revenueHistory.data.dailyRecords;
        const sortedDates = Object.keys(dailyRecords).sort((a, b) => parseVNDateKey(b) - parseVNDateKey(a));

        if (sortedDates.length === 0) {
            historyList.innerHTML = '<div style="padding: 10px; color: #888;">Chưa có dữ liệu chốt ca trong chu kỳ này.</div>';
        } else {
            sortedDates.forEach(date => {
                const rec = dailyRecords[date];
                const recNet = (rec.tongThu - (rec.tongNo || 0)) - (rec.tongChi || 0);
                historyList.innerHTML += `
                    <div class="inv-row" style="flex-direction: column; align-items: flex-start;">
                        <div style="font-weight: bold; margin-bottom: 5px; color: var(--text-main);">Ngày ${escapeHtml(date)}</div>
                        <div style="display: flex; justify-content: space-between; width: 100%; font-size: 0.9rem; flex-wrap: wrap; gap: 5px;">
                            <span>Thực nhận: <span style="font-weight: bold;">${recNet.toLocaleString('vi-VN')}đ</span></span>
                            <span>Thu: <span style="color: var(--primary);">${rec.tongThu.toLocaleString('vi-VN')}đ</span></span>
                            <span>Chi: <span style="color: var(--danger);">${(rec.tongChi || 0).toLocaleString('vi-VN')}đ</span></span>
                            <span>Bán: <span>${rec.tongLy} ly</span></span>
                        </div>
                    </div>
                `;
            });
        }
    }

    const detailList = document.getElementById('sales-detail-list');
    if (detailList) {
        detailList.innerHTML = '';
        const chiTiet = report.chiTietBan || {};
        if (Object.keys(chiTiet).length === 0) {
            detailList.innerHTML = '<div style="padding: 10px; color: #888;">Chưa có dữ liệu bán hàng.</div>';
        } else {
            for (let key in chiTiet) {
                detailList.innerHTML += `
                    <div class="inv-row" style="justify-content: space-between;">
                        <div class="inv-name" style="flex: 1; margin-right: 15px; font-weight: 500;">${escapeHtml(key)}</div>
                        <div style="font-weight: bold; color: var(--primary);">${chiTiet[key]} ly</div>
                    </div>
                `;
            }
        }
    }

    const recentOrdersList = document.getElementById('recent-orders-list');
    if (recentOrdersList) {
        recentOrdersList.innerHTML = '';
        const orders = report.orders || [];
        if (orders.length === 0) {
            recentOrdersList.innerHTML = '<div style="padding: 10px; color: #888;">Chưa có đơn hàng nào.</div>';
        } else {
            orders.forEach(order => {
                if (order.isExpense) {
                    recentOrdersList.innerHTML += `
                        <div class="order-history-item" style="border-left: 4px solid var(--danger);">
                            <div class="order-info">
                                <span class="order-time"><i class="far fa-clock"></i> ${escapeHtml(order.time)}</span>
                                <span style="font-size: 0.9rem; font-weight: bold; color: var(--danger);">[CHI TIỀN] ${escapeHtml(order.desc)}</span>
                                <span class="order-total" style="color: var(--danger);">- ${order.total.toLocaleString('vi-VN')}đ</span>
                            </div>
                            <button class="btn-void" onclick="voidOrder(${order.id})">Hủy</button>
                        </div>
                    `;
                } else {
                    const method = order.paymentMethod || 'Tiền mặt';
                    let methodClass = 'pay-cash';
                    if (method === 'Chuyển khoản') methodClass = 'pay-transfer';
                    else if (method === 'Nợ') methodClass = 'pay-debt';

                    const itemsList = Array.isArray(order.items) ? order.items : [];
                    const itemSummary = itemsList.map(i => {
                        const itemName = (i.item && i.item.name) ? i.item.name : (i.name || 'Món khác');
                        let s = `${i.qty || 1}x ${itemName}`;
                        if (i.note && i.note.trim() !== '') s += ` (Ghi chú: ${i.note.trim()})`;
                        return s;
                    }).join(', ');

                    const discountBadgeHtml = (order.discountAmount && order.discountAmount > 0)
                        ? `<span style="font-size:0.75rem;color:var(--danger);background:var(--danger-bg);padding:1px 6px;border-radius:99px;font-weight:600;">Giảm ${order.discountText || (Number(order.discountAmount).toLocaleString('vi-VN') + 'đ')}</span>`
                        : '';

                    recentOrdersList.innerHTML += `
                        <div class="order-history-item">
                            <div class="order-info">
                                <div style="display:flex;align-items:center;gap:6px;margin-bottom:3px;flex-wrap:wrap;">
                                    <span class="order-time"><i class="far fa-clock"></i> ${escapeHtml(order.time)}</span>
                                    <span class="pay-method-badge ${methodClass}">${escapeHtml(method)}</span>
                                    ${discountBadgeHtml}
                                </div>
                                <span style="font-size: 0.9rem;">${escapeHtml(itemSummary)}</span>
                                <span class="order-total">${(Number(order.total) || 0).toLocaleString('vi-VN')}đ</span>
                            </div>
                            <button class="btn-void" onclick="voidOrder(${order.id})">Hủy</button>
                        </div>
                    `;
                }
            });
        }
    }

    const list = document.getElementById('inventory-list');
    list.innerHTML = '';

    // Find default max stock for % calculation
    const defaultStockMap = {};
    KHO_MAC_DINH.forEach(d => { defaultStockMap[d.id] = d.stock; });

    // Collect low-stock items
    const lowStockItems = [];

    for (let key in khoHienTai) {
        const item = khoHienTai[key];
        const defaultMax = defaultStockMap[key] || item.stock || 1;
        const pct = Math.min(100, Math.round((item.stock / defaultMax) * 100));

        let levelClass = 'level-ok';
        if (pct <= 20) levelClass = 'level-danger';
        else if (pct <= 50) levelClass = 'level-warn';

        if (pct <= 20 && item.stock > 0) {
            lowStockItems.push(`${item.name} (${pct}%)`);
        }

        const isCustomIng = !defaultStockMap[key];
        const deleteIngBtnHtml = isCustomIng
            ? `<button type="button" onclick="deleteCustomIngredient('${key}')" title="Xóa nguyên liệu này" style="background:none;border:none;color:var(--danger);cursor:pointer;padding:2px 6px;font-size:0.85rem;"><i class="fas fa-trash"></i></button>`
            : '';

        list.innerHTML += `
            <div class="inv-stock-row">
                <div class="inv-stock-header">
                    <span class="inv-stock-name">${escapeHtml(item.name)}</span>
                    <span class="inv-stock-value ${levelClass}" style="display:flex;align-items:center;gap:4px;">
                        <input type="number" class="inv-input" id="inv_${key}" value="${item.stock}"
                            style="width:70px;text-align:right;border:1px solid var(--border-color);border-radius:4px;padding:2px 4px;font-size:0.85rem;"
                        > ${escapeHtml(item.unit)}
                        ${deleteIngBtnHtml}
                    </span>
                </div>
                <div class="progress-track">
                    <div class="progress-fill ${levelClass}" style="width:${pct}%"></div>
                </div>
            </div>
        `;
    }

    // Show or hide low stock alert
    const alertEl = document.getElementById('low-stock-alert');
    const alertNamesEl = document.getElementById('low-stock-names');
    if (alertEl && lowStockItems.length > 0) {
        alertEl.classList.remove('hidden');
        alertNamesEl.textContent = lowStockItems.join(', ');
    } else if (alertEl) {
        alertEl.classList.add('hidden');
    }

    // Render top items chart in report tab
    renderTopItemsChart(report.chiTietBan || {});
}

function renderTopItemsChart(chiTiet) {
    const chartEl = document.getElementById('top-items-chart');
    if (!chartEl) return;

    // Gộp tổng số ly theo tên món gốc (không bị tách rời giữa Size M, Size L và ghi chú)
    const groupedByDrink = {};
    for (const [rawName, count] of Object.entries(chiTiet)) {
        const shortName = rawName.replace(/ - Size [ML].*$/, '').replace(/ \([ML]\).*$/, '').replace(/ \(.*\)$/, '').trim();
        groupedByDrink[shortName] = (groupedByDrink[shortName] || 0) + (Number(count) || 0);
    }

    const entries = Object.entries(groupedByDrink).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (entries.length === 0) {
        chartEl.innerHTML = '<div style="color:var(--text-muted);font-size:0.9rem;padding:4px 0;">Chưa có dữ liệu bán hàng.</div>';
        return;
    }

    const maxVal = entries[0][1];
    chartEl.innerHTML = entries.map(([shortName, count]) => {
        const pct = Math.round((count / maxVal) * 100);
        return `
            <div class="chart-row">
                <div class="chart-label">
                    <span class="chart-label-name">${escapeHtml(shortName)}</span>
                    <span class="chart-label-count">${count} ly</span>
                </div>
                <div class="chart-bar-track">
                    <div class="chart-bar-fill" style="width:${pct}%"></div>
                </div>
            </div>
        `;
    }).join('');
}

document.getElementById('add-expense-btn').onclick = () => {
    const descInput = document.getElementById('expense-desc');
    const amountInput = document.getElementById('expense-amount');

    const desc = descInput.value.trim();
    const amount = parseInt(amountInput.value);

    let hasError = false;
    if (!desc) {
        descInput.classList.remove('input-shake');
        void descInput.offsetWidth;
        descInput.classList.add('input-shake');
        hasError = true;
    }
    if (isNaN(amount) || amount <= 0) {
        amountInput.classList.remove('input-shake');
        void amountInput.offsetWidth;
        amountInput.classList.add('input-shake');
        hasError = true;
    }

    if (hasError) {
        showToast('Vui lòng nhập nội dung và số tiền hợp lệ!');
        return;
    }

    const report = JSON.parse(localStorage.getItem('POS_BAOCAO')) || {
        tongThu: 0,
        tongLy: 0,
        tongChi: 0,
        tongTienMat: 0,
        tongChuyenKhoan: 0,
        tongNo: 0,
        chiTietBan: {},
        orders: [],
        migratedGross: true
    };

    // Ghi nhận tiền chi (không trừ vào tiền thu nữa)
    report.tongChi = (report.tongChi || 0) + amount;

    // Tạo bill chi tiền (F12: ID duy nhất chống trùng cùng millisecond)
    const uniqueExpId = (typeof window.generateUniqueId === 'function')
        ? window.generateUniqueId()
        : (Date.now() * 1000 + Math.floor(Math.random() * 1000));

    const orderObj = {
        id: uniqueExpId,
        time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        total: amount,
        items: [],
        isExpense: true,
        desc: desc
    };

    if (!report.orders) report.orders = [];
    report.orders.unshift(orderObj);
    if (report.orders.length > 1000) report.orders.pop();

    if (typeof addUnsyncedOrderId === 'function') {
        addUnsyncedOrderId(orderObj.id);
    }
    if (typeof markOrderLocallyTouched === 'function') {
        markOrderLocallyTouched(orderObj.id);
    }

    localStorage.setItem('POS_BAOCAO', JSON.stringify(report));

    // Đồng bộ chi tiền lên Cloud
    if (typeof syncExpenseToCloud === 'function') {
        syncExpenseToCloud(orderObj);
    }

    descInput.value = '';
    amountInput.value = '';

    renderInventory();
    alert('Đã ghi nhận khoản chi!');
};

document.getElementById('save-inventory-btn').onclick = () => {
    for (let key in khoHienTai) {
        const input = document.getElementById(`inv_${key}`);
        if (input) {
            khoHienTai[key].stock = parseFloat(input.value) || 0;
        }
    }
    localStorage.setItem('POS_KHO', JSON.stringify(khoHienTai));
    
    // Đồng bộ tồn kho lên Cloud
    if (typeof syncInventoryToCloud === 'function') {
        syncInventoryToCloud(khoHienTai);
    }

    updateVirtualStock(); // Cập nhật lại kho ảo và nút menu
    alert('Đã lưu tồn kho!');
}

document.getElementById('reset-inventory-btn').onclick = () => {
    if (confirm('Bạn có chắc chắn muốn khôi phục số lượng tồn kho về mặc định (theo code)? Tất cả tồn kho hiện tại sẽ bị ghi đè!')) {
        let defaultKho = {};
        KHO_MAC_DINH.forEach(item => {
            defaultKho[item.id] = { ...item };
        });
        localStorage.setItem('POS_KHO', JSON.stringify(defaultKho));
        khoHienTai = defaultKho;
        if (typeof syncInventoryToCloud === 'function') {
            syncInventoryToCloud(khoHienTai);
        }
        updateVirtualStock();
        renderInventory();
        alert('Đã khôi phục tồn kho mặc định thành công!');
    }
}

document.getElementById('close-shift-btn').onclick = async () => {
    if (confirm('Bạn có chắc chắn chốt ca? (Doanh thu hiện tại sẽ được cộng vào Lịch sử tháng, sau đó reset về 0)')) {
        const report = JSON.parse(localStorage.getItem('POS_BAOCAO')) || {};
        const oldOrders = Array.isArray(report.orders) ? [...report.orders] : [];
        revenueHistory.addShiftData(report); // Lưu vào struct lịch sử hằng ngày

        localStorage.setItem('POS_BAOCAO', JSON.stringify({
            tongThu: 0,
            tongTienMat: 0,
            tongChuyenKhoan: 0,
            tongNo: 0,
            tongLy: 0,
            tongChi: 0,
            chiTietBan: {},
            orders: []
        }));

        // Đánh dấu mốc thời gian mở ca mới và dọn đơn ca cũ trên Supabase Cloud để không bị kéo ngược lại
        if (typeof markShiftClosedNow === 'function') {
            await markShiftClosedNow(oldOrders);
        }

        renderInventory();
        alert('Chốt ca thành công! Doanh thu đã được lưu vào Báo Cáo Tháng.');
    }
}

// INIT APP
renderCategories();
renderMenu();
renderCart();

// VOID ORDER
window.voidOrder = async function (orderId) {
    if (!confirm('Bạn có chắc chắn muốn hủy giao dịch này?')) return;

    let report = JSON.parse(localStorage.getItem('POS_BAOCAO')) || {};
    let orders = report.orders || [];
    const orderIndex = orders.findIndex(o => String(o.id) === String(orderId));
    if (orderIndex === -1) return alert('Không tìm thấy giao dịch!');

    const order = orders[orderIndex];

    if (order.isExpense) {
        // Hủy chi tiền
        report.tongChi = (report.tongChi || 0) - order.total;
    } else {
        // Hủy đơn hàng -> trừ doanh thu
        report.tongThu -= order.total;

        if (order.paymentMethod === 'Chuyển khoản') {
            report.tongChuyenKhoan = Math.max(0, (report.tongChuyenKhoan || 0) - order.total);
        } else if (order.paymentMethod === 'Nợ') {
            report.tongNo = Math.max(0, (report.tongNo || 0) - order.total);
        } else {
            report.tongTienMat = Math.max(0, (report.tongTienMat || 0) - order.total);
        }

        let totalCups = (order.items || []).reduce((sum, item) => sum + item.qty, 0);
        report.tongLy -= totalCups;
        if (report.tongLy < 0) report.tongLy = 0;

        (order.items || []).forEach(item => {
            const key = window.buildSalesDetailKey
                ? window.buildSalesDetailKey(item)
                : `${item.item.name} - Size ${item.size}${item.addonText ? ` (+ ${item.addonText})` : ''}${item.note && item.note.trim() !== '' ? ` (Ghi chú: ${item.note.trim()})` : ''}`;
            const legacyCloudKey = `${(item.item && item.item.name) ? item.item.name : 'Món khác'} (${item.size || 'L'})`;

            if (report.chiTietBan) {
                if (report.chiTietBan[key]) {
                    report.chiTietBan[key] -= item.qty;
                    if (report.chiTietBan[key] <= 0) delete report.chiTietBan[key];
                } else if (report.chiTietBan[legacyCloudKey]) {
                    report.chiTietBan[legacyCloudKey] -= item.qty;
                    if (report.chiTietBan[legacyCloudKey] <= 0) delete report.chiTietBan[legacyCloudKey];
                }
            }
        });

        let currentActualStock = JSON.parse(localStorage.getItem('POS_KHO')) || {};
        (order.items || []).forEach(item => {
            const recipe = item.recipe;
            for (let nl in recipe) {
                if (currentActualStock[nl]) {
                    currentActualStock[nl].stock += (recipe[nl] * item.qty);
                }
            }
        });
        localStorage.setItem('POS_KHO', JSON.stringify(currentActualStock));
        khoHienTai = currentActualStock;
    }

    // Đánh dấu đã hủy để ngăn tuyệt đối việc Cloud kéo lại
    if (typeof addDeletedOrderId === 'function') {
        addDeletedOrderId(orderId);
    }
    if (typeof removeUnsyncedOrderId === 'function') {
        removeUnsyncedOrderId(orderId);
    }

    orders.splice(orderIndex, 1);
    report.orders = orders;

    localStorage.setItem('POS_BAOCAO', JSON.stringify(report));

    updateVirtualStock();
    renderInventory();

    // Đồng bộ hủy đơn và kho lên Cloud
    if (typeof voidOrderFromCloud === 'function') {
        await voidOrderFromCloud(orderId, order.isExpense);
    }
    if (typeof syncInventoryToCloud === 'function') {
        await syncInventoryToCloud(khoHienTai);
    }

    if (typeof showToast === 'function') {
        showToast('Hủy giao dịch thành công!');
    } else {
        alert('Hủy giao dịch thành công!');
    }
};

// WAKE LOCK API
let wakeLock = null;
async function requestWakeLock() {
    try {
        if ('wakeLock' in navigator) {
            wakeLock = await navigator.wakeLock.request('screen');
            wakeLock.addEventListener('release', () => {
                console.log('Screen Wake Lock released');
            });
            console.log('Screen Wake Lock acquired');
        }
    } catch (err) {
        console.error(`${err.name}, ${err.message}`);
    }
}
// Yêu cầu giữ màn hình sáng khi load app
requestWakeLock();
document.addEventListener('visibilitychange', () => {
    if (wakeLock !== null && document.visibilityState === 'visible') {
        requestWakeLock();
    }
});


window.toggleSection = function (id, btn) {
    const el = document.getElementById(id);
    const icon = btn.querySelector('i');
    if (el.style.display === 'none') {
        el.style.display = '';
        icon.classList.replace('fa-chevron-down', 'fa-chevron-up');
    } else {
        el.style.display = 'none';
        icon.classList.replace('fa-chevron-up', 'fa-chevron-down');
    }
}

// RECIPE EDITOR LOGIC
const recipeSelect = document.getElementById('recipe-select');
const recipeEditorContainer = document.getElementById('recipe-editor-container');
const recipeSizeTabs = document.getElementById('recipe-size-tabs');
const recipeIngredientsList = document.getElementById('recipe-ingredients-list');
const currentRecipeSizeSpan = document.getElementById('current-recipe-size');
const addIngredientSelect = document.getElementById('add-ingredient-select');

let selectedRecipeId = null;
let editingSize = null;
let draftRecipeMap = {}; // Bản nháp công thức trước khi bấm Lưu

function syncDraftFromRecipeInputs() {
    if (!editingSize || !draftRecipeMap[editingSize]) return;
    const inputs = document.querySelectorAll('.recipe-qty-input');
    inputs.forEach(input => {
        const nl_id = input.dataset.nl;
        const qty = parseFloat(input.value);
        if (!isNaN(qty) && qty > 0) {
            draftRecipeMap[editingSize][nl_id] = qty;
        }
    });
}

function renderRecipeSelect() {
    recipeSelect.innerHTML = '<option value="">-- Chọn món --</option>';
    currentMenu.forEach(item => {
        recipeSelect.innerHTML += `<option value="${item.id}">${escapeHtml(item.name)}</option>`;
    });
}

function renderAddIngredientSelect() {
    addIngredientSelect.innerHTML = '<option value="">-- Chọn nguyên liệu --</option>';
    const allIngredients = { ...Object.fromEntries(KHO_MAC_DINH.map(x => [x.id, x])), ...(khoHienTai || {}) };
    Object.values(allIngredients).forEach(nl => {
        addIngredientSelect.innerHTML += `<option value="${nl.id}">${escapeHtml(nl.name)} (${escapeHtml(nl.unit)})</option>`;
    });
}

recipeSelect.addEventListener('change', (e) => {
    selectedRecipeId = e.target.value;
    if (!selectedRecipeId) {
        recipeEditorContainer.style.display = 'none';
        draftRecipeMap = {};
        return;
    }

    const item = currentMenu.find(m => m.id === selectedRecipeId);
    draftRecipeMap = JSON.parse(JSON.stringify(item.congThuc || {}));
    recipeEditorContainer.style.display = 'block';

    recipeSizeTabs.innerHTML = '';
    const sizes = Object.keys(draftRecipeMap);
    if (sizes.length === 0) {
        recipeEditorContainer.style.display = 'none';
        return;
    }

    sizes.forEach(size => {
        const btn = document.createElement('button');
        btn.className = `btn-size`;
        btn.textContent = `Size ${size}`;
        btn.onclick = () => {
            syncDraftFromRecipeInputs();
            loadRecipeSize(size);
        };
        recipeSizeTabs.appendChild(btn);
    });

    loadRecipeSize(sizes[0]);
});

function loadRecipeSize(size) {
    editingSize = size;
    currentRecipeSizeSpan.textContent = size;

    Array.from(recipeSizeTabs.children).forEach(btn => {
        if (btn.textContent === `Size ${size}`) {
            btn.classList.add('active');
            btn.style.boxShadow = 'var(--shadow)';
        } else {
            btn.classList.remove('active');
            btn.style.boxShadow = 'none';
        }
    });

    renderRecipeIngredients();
}

function renderRecipeIngredients() {
    recipeIngredientsList.innerHTML = '';
    const recipe = draftRecipeMap[editingSize] || {};

    for (let nl_id in recipe) {
        const qty = recipe[nl_id];
        const nlName = getIngredientName(nl_id);
        const nlUnit = getIngredientUnit(nl_id);

        recipeIngredientsList.innerHTML += `
            <div class="recipe-ingredient-row">
                <div style="flex:1;font-weight:500;">${escapeHtml(nlName)}</div>
                <div class="recipe-ingredient-actions">
                    <input type="number" value="${qty}" class="recipe-qty-input" data-nl="${nl_id}">
                    <span class="recipe-unit">${escapeHtml(nlUnit)}</span>
                    <button onclick="removeRecipeIngredient('${nl_id}')" class="recipe-remove-btn"><i class="fas fa-trash"></i></button>
                </div>
            </div>
        `;
    }
}

window.removeRecipeIngredient = function (nl_id) {
    syncDraftFromRecipeInputs();
    if (draftRecipeMap[editingSize]) {
        delete draftRecipeMap[editingSize][nl_id];
    }
    renderRecipeIngredients();
};

document.getElementById('add-ingredient-btn').onclick = () => {
    const nl_id = addIngredientSelect.value;
    const qty = parseFloat(document.getElementById('add-ingredient-qty').value);

    if (!nl_id || isNaN(qty) || qty <= 0) {
        alert('Vui lòng chọn nguyên liệu và nhập số lượng hợp lệ!');
        return;
    }

    syncDraftFromRecipeInputs();
    if (!draftRecipeMap[editingSize]) draftRecipeMap[editingSize] = {};
    draftRecipeMap[editingSize][nl_id] = qty;

    document.getElementById('add-ingredient-qty').value = '';
    addIngredientSelect.value = '';

    renderRecipeIngredients();
};

document.getElementById('save-recipe-btn').onclick = () => {
    if (!selectedRecipeId || !editingSize) return;

    syncDraftFromRecipeInputs();
    const item = currentMenu.find(m => m.id === selectedRecipeId);
    if (item) {
        item.congThuc = JSON.parse(JSON.stringify(draftRecipeMap));
    }

    localStorage.setItem('POS_MENU', JSON.stringify(currentMenu));
    if (typeof window.syncMenuToCloud === 'function') window.syncMenuToCloud();
    updateVirtualStock(); // Cập nhật lại kho ảo và nút bấm
    alert('Đã lưu công thức thành công!');
};

document.getElementById('reset-recipes-btn').onclick = () => {
    if (confirm('Bạn có chắc chắn muốn khôi phục TẤT CẢ công thức về mặc định?')) {
        currentMenu = JSON.parse(JSON.stringify(MENU));
        localStorage.setItem('POS_MENU', JSON.stringify(currentMenu));
        if (typeof window.syncMenuToCloud === 'function') window.syncMenuToCloud();
        renderRecipeSelect();
        if (selectedRecipeId) {
            recipeSelect.value = selectedRecipeId;
            recipeSelect.dispatchEvent(new Event('change'));
        }
        updateVirtualStock();
        alert('Đã khôi phục công thức gốc!');
    }
};

// Khởi tạo options
renderRecipeSelect();
renderAddIngredientSelect();

// TACTILE RIPPLE MICRO-INTERACTION
document.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('.btn-size, .cat-btn, .checkout-btn, .btn-primary, .btn-danger, .btn-secondary, .nav-btn, .delete-btn, .qty-btn');
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const ripple = document.createElement('span');
    ripple.className = 'ripple-wave';
    const size = Math.max(rect.width, rect.height);
    ripple.style.width = ripple.style.height = `${size}px`;
    ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
    btn.appendChild(ripple);
    setTimeout(() => ripple.remove(), 550);
});

// ==========================================================================
// QUẢN LÝ MENU & GIÁ BÁN (TAB CÀI ĐẶT)
// ==========================================================================
let currentManageCategory = 'all';

function renderMenuManageCatFilter() {
    const filterContainer = document.getElementById('menu-manage-cat-filter');
    if (!filterContainer) return;

    const cats = ['all', ...new Set(currentMenu.map(m => m.category))];
    filterContainer.innerHTML = '';

    cats.forEach(cat => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `cat-btn ${cat === currentManageCategory ? 'active' : ''}`;
        if (cat === 'all') {
            btn.textContent = '🌟 Tất cả';
        } else {
            const icon = CAT_ICON_MAP[cat] || '';
            btn.textContent = icon ? `${icon} ${cat}` : cat;
        }
        btn.onclick = () => {
            currentManageCategory = cat;
            document.querySelectorAll('#menu-manage-cat-filter .cat-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            renderMenuManagerList();
        };
        filterContainer.appendChild(btn);
    });
}

function renderMenuManagerList() {
    const container = document.getElementById('menu-manager-list');
    if (!container) return;

    container.innerHTML = '';
    const items = currentManageCategory === 'all'
        ? currentMenu
        : currentMenu.filter(m => m.category === currentManageCategory);

    if (items.length === 0) {
        container.innerHTML = `<div style="text-align:center;padding:20px;color:var(--text-muted);font-size:0.9rem;">Không có món nào trong nhóm này.</div>`;
        return;
    }

    items.forEach(item => {
        const isCustom = item.id.startsWith('custom_');
        const card = document.createElement('div');
        card.className = `menu-manage-card ${item.disabled ? 'is-disabled' : ''}`;
        card.innerHTML = `
            <div class="menu-manage-header">
                <div class="menu-manage-title">
                    <span class="menu-manage-icon">${escapeHtml(item.icon || '☕')}</span>
                    <div>
                        <div class="menu-manage-name">${escapeHtml(item.name)}</div>
                        <span class="menu-manage-cat-tag">${escapeHtml(item.category)}</span>
                    </div>
                </div>
                <div style="display:flex;align-items:center;gap:10px;">
                    <label class="switch-wrap" title="Bật/Tắt bán món này">
                        <input type="checkbox" ${item.disabled ? '' : 'checked'} onchange="toggleItemAvailability('${item.id}', this.checked)">
                        <span class="switch-slider"></span>
                        <span class="switch-label">${item.disabled ? 'Tạm ngưng' : 'Đang bán'}</span>
                    </label>
                    ${isCustom ? `<button type="button" class="btn-delete-custom-item" onclick="deleteCustomMenuItem('${item.id}')" title="Xóa món này"><i class="fas fa-trash"></i></button>` : ''}
                </div>
            </div>
            <div class="menu-manage-prices">
                <div class="price-input-group">
                    <label>Size M:</label>
                    <input type="number" step="1000" min="0" placeholder="Chưa có" value="${item.price.M || ''}" onchange="updateItemPrice('${item.id}', 'M', this.value)">
                    <span style="font-size:0.8rem;color:var(--text-muted);">đ</span>
                </div>
                <div class="price-input-group">
                    <label>Size L:</label>
                    <input type="number" step="1000" min="0" placeholder="Chưa có" value="${item.price.L || ''}" onchange="updateItemPrice('${item.id}', 'L', this.value)">
                    <span style="font-size:0.8rem;color:var(--text-muted);">đ</span>
                </div>
            </div>
        `;
        container.appendChild(card);
    });
}

window.toggleItemAvailability = function (itemId, isAvailable) {
    const item = currentMenu.find(m => m.id === itemId);
    if (item) {
        item.disabled = !isAvailable;
        localStorage.setItem('POS_MENU', JSON.stringify(currentMenu));
        if (typeof window.syncMenuToCloud === 'function') window.syncMenuToCloud();
        renderMenu();
        renderMenuManagerList();
        showToast(isAvailable ? `Đã mở bán: ${item.name}` : `Đã tạm ngưng: ${item.name}`);
    }
};

window.updateItemPrice = function (itemId, size, newPrice) {
    const item = currentMenu.find(m => m.id === itemId);
    if (!item) return;

    const val = parseInt(newPrice);
    if (isNaN(val) || val <= 0) {
        delete item.price[size];
    } else {
        item.price[size] = val;
        // Nếu món vốn chỉ có 1 size mà được thêm giá cho size mới, tự động khởi tạo công thức mặc định cho size đó
        if (!item.congThuc) item.congThuc = {};
        if (!item.congThuc[size] || Object.keys(item.congThuc[size]).length === 0) {
            const otherSize = size === 'M' ? 'L' : 'M';
            if (item.congThuc[otherSize]) {
                const cloned = { ...item.congThuc[otherSize] };
                delete cloned.nl_ly_m;
                delete cloned.nl_ly_l;
                cloned[size === 'M' ? 'nl_ly_m' : 'nl_ly_l'] = 1;
                item.congThuc[size] = cloned;
            } else {
                item.congThuc[size] = { [size === 'M' ? 'nl_ly_m' : 'nl_ly_l']: 1 };
            }
        }
    }

    localStorage.setItem('POS_MENU', JSON.stringify(currentMenu));
    if (typeof window.syncMenuToCloud === 'function') window.syncMenuToCloud();
    renderMenu();
    if (selectedRecipeId === itemId) {
        recipeSelect.dispatchEvent(new Event('change'));
    }
    showToast(`Đã đổi giá ${item.name} (${size})!`);
};

window.deleteCustomMenuItem = function (itemId) {
    const item = currentMenu.find(m => m.id === itemId);
    if (!item) return;

    if (confirm(`Bạn có chắc muốn xóa vĩnh viễn món "${item.name}" khỏi menu?`)) {
        currentMenu = currentMenu.filter(m => m.id !== itemId);
        localStorage.setItem('POS_MENU', JSON.stringify(currentMenu));
        if (typeof window.syncMenuToCloud === 'function') window.syncMenuToCloud();
        renderCategories();
        renderMenu();
        renderMenuManageCatFilter();
        renderMenuManagerList();
        renderRecipeSelect();
        showToast(`Đã xóa món "${item.name}"`);
    }
};

window.resetDefaultMenu = function () {
    if (confirm('Khôi phục toàn bộ danh sách món và giá bán về mặc định ban đầu?')) {
        currentMenu = JSON.parse(JSON.stringify(MENU));
        localStorage.setItem('POS_MENU', JSON.stringify(currentMenu));
        if (typeof window.syncMenuToCloud === 'function') window.syncMenuToCloud();
        renderCategories();
        renderMenu();
        renderMenuManageCatFilter();
        renderMenuManagerList();
        renderRecipeSelect();
        showToast('Đã khôi phục menu gốc!');
    }
};

// MODAL THÊM MÓN MỚI
const addItemModal = document.getElementById('add-item-modal');
const openAddItemBtn = document.getElementById('open-add-item-btn');
const closeAddItemBtn = document.getElementById('close-add-item-modal-btn');
const submitNewItemBtn = document.getElementById('submit-new-item-btn');

if (openAddItemBtn && addItemModal) {
    openAddItemBtn.onclick = () => {
        document.getElementById('new-item-name').value = '';
        document.getElementById('new-item-price-m').value = '';
        document.getElementById('new-item-price-l').value = '';
        document.getElementById('new-item-addon-sua').checked = false;
        document.getElementById('new-item-addon-matcha').checked = false;
        addItemModal.classList.add('active');
    };
}

if (closeAddItemBtn && addItemModal) {
    closeAddItemBtn.onclick = () => {
        addItemModal.classList.remove('active');
    };
}

if (submitNewItemBtn && addItemModal) {
    submitNewItemBtn.onclick = () => {
        const name = document.getElementById('new-item-name').value.trim();
        const category = document.getElementById('new-item-category').value;
        const icon = document.getElementById('new-item-icon').value;
        const priceM = parseInt(document.getElementById('new-item-price-m').value);
        const priceL = parseInt(document.getElementById('new-item-price-l').value);
        const hasAddonSua = document.getElementById('new-item-addon-sua').checked;
        const hasAddonMatcha = document.getElementById('new-item-addon-matcha').checked;

        if (!name) {
            alert('Vui lòng nhập tên món!');
            return;
        }

        const priceObj = {};
        if (!isNaN(priceM) && priceM > 0) priceObj.M = priceM;
        if (!isNaN(priceL) && priceL > 0) priceObj.L = priceL;

        if (Object.keys(priceObj).length === 0) {
            alert('Vui lòng nhập ít nhất giá của Size M hoặc Size L!');
            return;
        }

        const id = 'custom_' + ((typeof window.generateUniqueId === 'function') ? window.generateUniqueId() : Date.now());
        const customCongThuc = {};
        if (priceObj.M) customCongThuc.M = { nl_ly_m: 1 };
        if (priceObj.L) customCongThuc.L = { nl_ly_l: 1 };

        const newItem = {
            id,
            name,
            category,
            icon,
            price: priceObj,
            hasAddonSua,
            hasAddonMatcha,
            congThuc: customCongThuc,
            disabled: false
        };

        currentMenu.push(newItem);
        localStorage.setItem('POS_MENU', JSON.stringify(currentMenu));
        if (typeof window.syncMenuToCloud === 'function') window.syncMenuToCloud();

        addItemModal.classList.remove('active');
        renderCategories();
        renderMenu();
        renderMenuManageCatFilter();
        renderMenuManagerList();
        renderRecipeSelect();
        showToast(`Đã thêm món mới: ${name}!`);
    };
}

// F10: HÀM ÁP DỤNG MENU ĐỒNG BỘ TỪ CLOUD VỀ MÁY
window.applySyncedMenu = function (syncedMenu) {
    if (!Array.isArray(syncedMenu) || syncedMenu.length === 0) return;
    currentMenu = syncedMenu;
    renderCategories();
    updateVirtualStock();
    renderMenuManageCatFilter();
    renderMenuManagerList();
    renderRecipeSelect();
};

// F17: MODAL THÊM & XÓA NGUYÊN LIỆU MỚI TRONG KHO
const addIngredientModal = document.getElementById('add-ingredient-modal');
const openAddIngredientBtn = document.getElementById('open-add-ingredient-btn');
const closeAddIngredientBtn = document.getElementById('close-add-ingredient-modal-btn');
const submitNewIngredientBtn = document.getElementById('submit-new-ingredient-btn');

if (openAddIngredientBtn && addIngredientModal) {
    openAddIngredientBtn.onclick = () => {
        document.getElementById('new-ing-name').value = '';
        document.getElementById('new-ing-stock').value = '';
        document.getElementById('new-ing-unit').value = 'ml';
        addIngredientModal.classList.add('active');
    };
}

if (closeAddIngredientBtn && addIngredientModal) {
    closeAddIngredientBtn.onclick = () => {
        addIngredientModal.classList.remove('active');
    };
}

if (submitNewIngredientBtn && addIngredientModal) {
    submitNewIngredientBtn.onclick = () => {
        const name = document.getElementById('new-ing-name').value.trim();
        const stockVal = parseFloat(document.getElementById('new-ing-stock').value);
        const unit = document.getElementById('new-ing-unit').value.trim() || 'ml';

        if (!name) {
            alert('Vui lòng nhập tên nguyên liệu!');
            return;
        }
        if (isNaN(stockVal) || stockVal < 0) {
            alert('Vui lòng nhập số lượng tồn ban đầu hợp lệ (>= 0)!');
            return;
        }

        const uniqueSuffix = (typeof window.generateUniqueId === 'function') ? window.generateUniqueId() : Date.now();
        const id = 'nl_custom_' + uniqueSuffix;

        khoHienTai[id] = {
            id,
            name,
            stock: stockVal,
            unit
        };
        localStorage.setItem('POS_KHO', JSON.stringify(khoHienTai));
        if (typeof window.markIngredientUnsynced === 'function') {
            window.markIngredientUnsynced(id);
        }
        if (typeof syncInventoryToCloud === 'function') {
            syncInventoryToCloud(khoHienTai);
        }

        addIngredientModal.classList.remove('active');
        updateVirtualStock();
        renderInventory();
        renderAddIngredientSelect();
        showToast(`Đã thêm nguyên liệu: ${name}!`);
    };
}

window.deleteCustomIngredient = function (ingId) {
    const item = khoHienTai[ingId];
    if (!item) return;
    if (KHO_MAC_DINH.some(d => d.id === ingId)) {
        alert('Không thể xóa nguyên liệu mặc định của hệ thống!');
        return;
    }
    if (confirm(`Bạn có chắc muốn xóa nguyên liệu "${item.name}" khỏi kho?`)) {
        delete khoHienTai[ingId];
        localStorage.setItem('POS_KHO', JSON.stringify(khoHienTai));
        if (typeof window.deleteIngredientFromCloud === 'function') {
            window.deleteIngredientFromCloud(ingId);
        }
        updateVirtualStock();
        renderInventory();
        renderAddIngredientSelect();
        showToast(`Đã xóa nguyên liệu "${item.name}"`);
    }
};

// Khởi tạo menu manager
renderMenuManageCatFilter();
renderMenuManagerList();

// ĐÓNG MODAL KHI CLICK RA NGOÀI NỀN MỜ (LIGHT DISMISS) HOẶC ẤN PHÍM ESC
document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            overlay.classList.remove('active');
        }
    });
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));
        if (cartDrawer && cartDrawer.classList.contains('open')) {
            closeCart();
        }
    }
});

// ==========================================================================
// SERVICE WORKER & PWA INSTALL LOGIC
// ==========================================================================
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').then((reg) => {
            console.log('HanKafe ServiceWorker registered:', reg.scope);
        }).catch((err) => {
            console.log('HanKafe ServiceWorker failed:', err);
        });
    });
}

let deferredPwaPrompt = null;
const pwaInstallBtn = document.getElementById('pwa-install-btn');

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    if (pwaInstallBtn) {
        pwaInstallBtn.innerHTML = '<i class="fas fa-download"></i> Cài Đặt Ngay';
    }
});

if (pwaInstallBtn) {
    pwaInstallBtn.onclick = async () => {
        if (deferredPwaPrompt) {
            deferredPwaPrompt.prompt();
            const { outcome } = await deferredPwaPrompt.userChoice;
            if (outcome === 'accepted') {
                showToast('Đang cài đặt Han.Kafé về màn hình chính...');
            }
            deferredPwaPrompt = null;
        } else {
            const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
            if (isIOS) {
                alert('Để cài đặt trên iPhone/iPad:\n1. Bấm nút Chia Sẻ (icon mũi tên ở thanh Safari)\n2. Chọn "Thêm vào MH chính" (Add to Home Screen)');
            } else {
                alert('Ứng dụng đã sẵn sàng chạy Offline!\nNếu muốn cài đặt ra màn hình chính, hãy mở Menu trình duyệt (dấu 3 chấm) -> Chọn "Cài đặt ứng dụng" hoặc "Thêm vào màn hình chính".');
            }
        }
    };
}

window.addEventListener('appinstalled', () => {
    showToast('Han.Kafé đã được cài đặt thành công!');
    if (pwaInstallBtn) {
        pwaInstallBtn.innerHTML = '✓ Đã Cài Đặt';
        pwaInstallBtn.disabled = true;
    }
});

