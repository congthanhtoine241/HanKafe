// ==========================================================================
// HANKAFE - SUPABASE CLOUD SYNC & REALTIME MODULE (TWO-WAY OFFLINE-FIRST)
// ==========================================================================

const SUPABASE_URL = (typeof SUPABASE_CONFIG !== 'undefined' && SUPABASE_CONFIG.url)
    ? SUPABASE_CONFIG.url
    : (localStorage.getItem('POS_SUPABASE_URL') || '');

const SUPABASE_KEY = (typeof SUPABASE_CONFIG !== 'undefined' && SUPABASE_CONFIG.key)
    ? SUPABASE_CONFIG.key
    : (localStorage.getItem('POS_SUPABASE_KEY') || '');

let supabaseClient = null;
let isCloudConnected = false;
let realtimeChannel = null;
let isSyncing = false;
let pendingPull = false; // F03: Hàng đợi nếu có sự kiện Realtime đến trong lúc đang pullCloudData
let isRealtimeSubscribed = false;
const inFlightSyncPromises = new Map(); // Tránh đẩy trùng & giúp pullCloudData chờ sync đang chạy
const protectedLocalOrderIds = new Map(); // Bảo vệ đơn vừa tạo/vừa đẩy xong khỏi snapshot cũ của Cloud

window.markOrderLocallyTouched = function (id) {
    if (id === undefined || id === null) return;
    protectedLocalOrderIds.set(String(id), Date.now());
    if (isSyncing) {
        pendingPull = true;
    }
};

// META KEYS TRONG BẢNG INVENTORY ĐỂ ĐỒNG BỘ BÁO CÁO THÁNG (F04) & MENU/CÔNG THỨC (F10)
const CLOUD_META_HISTORY_ID = '__META_REVENUE_HISTORY__';
const CLOUD_META_MENU_ID = '__META_MENU_CONFIG__';
const CLOUD_META_SHIFT_ID = '__META_SHIFT_STATE__';

// HELPER SINH ID DUY NHẤT CHỐNG TRÙNG LẶP CÙNG MILLISECOND (F12)
let _lastGeneratedTs = 0;
let _seqCounter = 0;
window.generateUniqueId = function () {
    const now = Date.now();
    if (now === _lastGeneratedTs) {
        _seqCounter++;
    } else {
        _lastGeneratedTs = now;
        _seqCounter = 0;
    }
    return now * 1000 + (_seqCounter % 1000);
};

// HELPER ĐỊNH DẠNG GIỜ HH:mm ĐỒNG NHẤT GIỮA ĐƠN HÀNG & CHI TIỀN (F07)
window.formatOrderTimeHHMM = function (dateInput) {
    try {
        const d = dateInput ? new Date(dateInput) : new Date();
        if (isNaN(d.getTime())) return '00:00';
        return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
        return '00:00';
    }
};

try {
    if (typeof supabase !== 'undefined' && supabase.createClient && SUPABASE_URL && SUPABASE_KEY) {
        supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
        isCloudConnected = true;
        console.log('HanKafe: Supabase client initialized.');
    }
} catch (e) {
    console.warn('HanKafe: Supabase client init error:', e);
}

// CẬP NHẬT TRẠNG THÁI CLOUD TRÊN HEADER & CÀI ĐẶT
function updateCloudStatus(connected, text) {
    const statusDot = document.querySelector('.status-dot');
    const statusText = document.querySelector('.status-text');
    const cloudStatusText = document.getElementById('cloud-status-text');
    const cloudStatusDot = document.getElementById('cloud-status-dot');

    if (statusDot && statusText) {
        if (connected) {
            statusDot.style.background = '#16a34a';
            statusDot.style.boxShadow = '0 0 8px #16a34a';
            statusText.textContent = text || 'Đang mở ca · Cloud';
        } else {
            statusDot.style.background = '#eab308';
            statusDot.style.boxShadow = '0 0 8px #eab308';
            statusText.textContent = text || 'Đang mở ca · Offline';
        }
    }

    if (cloudStatusText && cloudStatusDot) {
        if (connected) {
            cloudStatusDot.style.background = '#16a34a';
            cloudStatusText.textContent = text || 'Đã kết nối mây Supabase';
        } else {
            cloudStatusDot.style.background = '#eab308';
            cloudStatusText.textContent = text || 'Đang hoạt động offline';
        }
    }
}

// ==========================================================================
// 1. ĐẨY DỮ LIỆU LÊN CLOUD (PUSH)
// ==========================================================================

// F08 & F12: NHÚNG METADATA (paymentMethod, discountText, discountAmount, originalTotal)
// VÀO TRONG MẢNG ITEMS ĐỂ DÙ SUPABASE THIẾU CỘT PAYMENT_METHOD VẪN KHÔNG BAO GIỜ MẤT!
function attachOrderMetaToItems(orderObj) {
    const rawItems = Array.isArray(orderObj.items) ? orderObj.items : [];
    return rawItems.map((it, idx) => {
        const cloned = { ...it };
        if (idx === 0) {
            cloned._orderMeta = {
                paymentMethod: orderObj.paymentMethod || 'Tiền mặt',
                discountText: orderObj.discountText || '',
                discountAmount: Number(orderObj.discountAmount) || 0,
                originalTotal: Number(orderObj.originalTotal) || Number(orderObj.total) || 0,
                shiftId: getShiftStartTime()
            };
        }
        return cloned;
    });
}

function extractOrderMetaFromItems(items, fallbackPaymentMethod) {
    let paymentMethod = fallbackPaymentMethod || '';
    let discountText = '';
    let discountAmount = 0;
    let originalTotal = 0;
    let shiftId = 0;

    if (Array.isArray(items) && items.length > 0 && items[0] && items[0]._orderMeta) {
        const meta = items[0]._orderMeta;
        if (!paymentMethod && meta.paymentMethod) paymentMethod = meta.paymentMethod;
        discountText = meta.discountText || '';
        discountAmount = Number(meta.discountAmount) || 0;
        originalTotal = Number(meta.originalTotal) || 0;
        shiftId = Number(meta.shiftId) || 0;
    }

    return {
        paymentMethod: paymentMethod || 'Tiền mặt',
        discountText,
        discountAmount,
        originalTotal,
        shiftId
    };
}

// ĐỒNG BỘ ĐƠN HÀNG LÊN CLOUD (TỰ HỒI PHỤC NẾU THIẾU CỘT PAYMENT_METHOD - F08)
async function syncOrderToCloud(orderObj) {
    if (!orderObj || !orderObj.id || !supabaseClient || !navigator.onLine) return false;
    const idStr = String(orderObj.id);
    if (getDeletedOrderIds().has(idStr)) return false;

    window.markOrderLocallyTouched(idStr);
    if (inFlightSyncPromises.has(idStr)) {
        return inFlightSyncPromises.get(idStr);
    }

    const syncPromise = (async () => {
        try {
            const itemsWithMeta = attachOrderMetaToItems(orderObj);
            let payload = {
                id: idStr,
                order_time: orderObj.time,
                total: Number(orderObj.total),
                items: itemsWithMeta
            };
            if (orderObj.paymentMethod) {
                payload.payment_method = orderObj.paymentMethod;
            }

            let { error } = await supabaseClient.from('orders').upsert(payload);

            // Tự động hồi phục nếu cột payment_method chưa tồn tại trên Supabase (nhưng vẫn giữ _orderMeta trong items!)
            if (error && error.message && error.message.toLowerCase().includes('payment_method')) {
                console.warn('Cột payment_method chưa có trên Supabase, đang lưu đơn kèm _orderMeta trong items...');
                delete payload.payment_method;
                const retry = await supabaseClient.from('orders').upsert(payload);
                error = retry.error;
            }

            if (error) {
                console.warn('Lỗi đồng bộ đơn hàng Supabase:', error.message);
                return false;
            } else {
                window.markOrderLocallyTouched(idStr);
                updateCloudStatus(true, 'Đang mở ca · Cloud');
                removeUnsyncedOrderId(orderObj.id);
                console.log('HanKafe: Đã đẩy đơn hàng lên Supabase ID:', orderObj.id);
                return true;
            }
        } catch (e) {
            console.warn('Lỗi mạng khi đồng bộ đơn hàng:', e);
            return false;
        }
    })().finally(() => {
        inFlightSyncPromises.delete(idStr);
    });

    inFlightSyncPromises.set(idStr, syncPromise);
    return syncPromise;
}

// QUẢN LÝ ĐƠN CHƯA ĐỒNG BỘ (OFFLINE CHƯA LÊN CLOUD)
function getUnsyncedOrderIds() {
    try {
        const list = JSON.parse(localStorage.getItem('POS_UNSYNCED_ORDERS') || '[]');
        return new Set(list.map(String));
    } catch (e) {
        return new Set();
    }
}

window.addUnsyncedOrderId = function (id) {
    try {
        const list = JSON.parse(localStorage.getItem('POS_UNSYNCED_ORDERS') || '[]');
        const strId = String(id);
        if (!list.includes(strId)) {
            list.push(strId);
            localStorage.setItem('POS_UNSYNCED_ORDERS', JSON.stringify(list));
        }
    } catch (e) {}
};

window.removeUnsyncedOrderId = function (id) {
    try {
        let list = JSON.parse(localStorage.getItem('POS_UNSYNCED_ORDERS') || '[]');
        const strId = String(id);
        list = list.filter(item => item !== strId);
        localStorage.setItem('POS_UNSYNCED_ORDERS', JSON.stringify(list));
    } catch (e) {}
};

// QUẢN LÝ DANH SÁCH ĐƠN ĐÃ HỦY (TOMBSTONE TRÁNH BỊ CLOUD KÉO LẠI)
function getDeletedOrderIds() {
    try {
        const list = JSON.parse(localStorage.getItem('POS_DELETED_ORDERS') || '[]');
        return new Set(list.map(String));
    } catch (e) {
        return new Set();
    }
}

window.addDeletedOrderId = function (id) {
    try {
        const list = JSON.parse(localStorage.getItem('POS_DELETED_ORDERS') || '[]');
        const strId = String(id);
        if (!list.includes(strId)) {
            list.push(strId);
            localStorage.setItem('POS_DELETED_ORDERS', JSON.stringify(list.slice(-500)));
        }
    } catch (e) {}
};

// MỐC THỜI GIAN MỞ CA HIỆN TẠI
function getShiftStartTime() {
    const val = Number(localStorage.getItem('POS_SHIFT_START_TIME') || '0');
    return isNaN(val) ? 0 : val;
}

// F04 & F06: ĐỒNG BỘ BÁO CÁO THÁNG VÀ TRẠNG THÁI CHỐT CA LÊN CLOUD
window.syncRevenueHistoryToCloud = async function () {
    if (!supabaseClient || !navigator.onLine) return false;
    try {
        const historyRaw = localStorage.getItem('POS_REVENUE_HISTORY');
        if (!historyRaw) return false;
        const shiftTs = getShiftStartTime();
        const rows = [
            {
                id: CLOUD_META_HISTORY_ID,
                name: historyRaw,
                stock: Date.now(),
                unit: 'meta',
                updated_at: new Date().toISOString()
            },
            {
                id: CLOUD_META_SHIFT_ID,
                name: String(shiftTs),
                stock: shiftTs,
                unit: 'meta',
                updated_at: new Date().toISOString()
            }
        ];
        const { error } = await supabaseClient.from('inventory').upsert(rows);
        if (error) {
            console.warn('Lỗi đồng bộ Báo cáo tháng lên Cloud:', error.message);
            return false;
        }
        return true;
    } catch (e) {
        console.warn('Lỗi mạng khi đồng bộ Báo cáo tháng:', e);
        return false;
    }
};

// F10: ĐỒNG BỘ MENU, GIÁ BÁN & CÔNG THỨC LÊN CLOUD
window.syncMenuToCloud = async function () {
    if (!supabaseClient || !navigator.onLine) return false;
    try {
        const menuRaw = localStorage.getItem('POS_MENU');
        if (!menuRaw) return false;
        const ts = Date.now();
        localStorage.setItem('POS_MENU_UPDATED_AT', String(ts));
        const { error } = await supabaseClient.from('inventory').upsert([
            {
                id: CLOUD_META_MENU_ID,
                name: menuRaw,
                stock: ts,
                unit: 'meta',
                updated_at: new Date().toISOString()
            }
        ]);
        if (error) {
            console.warn('Lỗi đồng bộ Menu lên Cloud:', error.message);
            return false;
        }
        return true;
    } catch (e) {
        console.warn('Lỗi mạng khi đồng bộ Menu:', e);
        return false;
    }
};

window.markShiftClosedNow = async function (ordersToClear = []) {
    const nowTs = Date.now();
    localStorage.setItem('POS_SHIFT_START_TIME', String(nowTs));
    if (Array.isArray(ordersToClear)) {
        ordersToClear.forEach(o => {
            if (o && o.id) {
                addDeletedOrderId(o.id);
                removeUnsyncedOrderId(o.id);
            }
        });
    }
    // Dọn dẹp các đơn & chi tiêu của ca đã chốt trên Supabase để Cloud luôn sạch cho ca mới
    if (supabaseClient && navigator.onLine && Array.isArray(ordersToClear) && ordersToClear.length > 0) {
        for (const o of ordersToClear) {
            if (o && o.id) {
                await voidOrderFromCloud(o.id, !!o.isExpense);
            }
        }
    }
    // F04: Đẩy ngay Báo cáo tháng mới chốt lên Cloud để máy kia nhận được tức thì
    await window.syncRevenueHistoryToCloud();
};

// CHUẨN HÓA KHÓA CHI TIẾT BÁN ĐỒNG NHẤT GIỮA LOCAL VÀ CLOUD
window.buildSalesDetailKey = function (it) {
    const name = (it.item && it.item.name) ? it.item.name : (it.name || 'Món khác');
    const size = it.size || 'L';
    let key = `${name} - Size ${size}`;
    if (it.addonText) {
        key += ` (+ ${it.addonText})`;
    }
    if (it.note && it.note.trim() !== '') {
        key += ` (Ghi chú: ${it.note.trim()})`;
    }
    return key;
};

// HỦY ĐƠN TRÊN CLOUD (HỖ TRỢ CẢ ORDERS VÀ EXPENSES, KIỂU DỮ LIỆU INT8 VÀ TEXT)
window.voidOrderFromCloud = async function (orderId, isExpense = false) {
    if (typeof addDeletedOrderId === 'function') {
        addDeletedOrderId(orderId);
    }
    if (typeof removeUnsyncedOrderId === 'function') {
        removeUnsyncedOrderId(orderId);
    }
    if (!supabaseClient || !navigator.onLine) return { success: true };

    const targetTable = isExpense ? 'expenses' : 'orders';
    const numId = Number(orderId);
    const safeId = isNaN(numId) ? String(orderId) : numId;

    try {
        let { error } = await supabaseClient.from(targetTable).delete().eq('id', safeId);
        if (error) {
            const altId = isNaN(numId) ? numId : String(orderId);
            const retry = await supabaseClient.from(targetTable).delete().eq('id', altId);
            error = retry.error;
        }

        if (error) {
            console.warn(`Lỗi xóa đơn Supabase (${targetTable}):`, error.message);
            return { success: false, error };
        } else {
            console.log(`HanKafe: Đã xóa thành công ${targetTable} ID:`, orderId);
            return { success: true };
        }
    } catch (e) {
        console.warn('Lỗi mạng khi xóa đơn:', e);
        return { success: false, error: e };
    }
};

// F01, F02, F07: ĐỒNG BỘ CHI TIỀN LÊN CLOUD (LƯU KÈM GIỜ CHI & XÓA KHỎI UNSYNCED KHI THÀNH CÔNG)
function packExpenseDescription(desc, timeStr) {
    const cleanDesc = (desc || 'Chi tiền').trim();
    const cleanTime = (timeStr || window.formatOrderTimeHHMM()).trim();
    if (/^\[\d{1,2}:\d{2}\]\s*/.test(cleanDesc)) return cleanDesc;
    return `[${cleanTime}] ${cleanDesc}`;
}

function unpackExpenseDescription(rawDesc, createdAt) {
    const str = String(rawDesc || 'Chi tiêu');
    const match = str.match(/^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.*)$/);
    if (match) {
        return {
            time: match[1].slice(0, 5),
            desc: match[2] || 'Chi tiêu'
        };
    }
    return {
        time: createdAt ? window.formatOrderTimeHHMM(createdAt) : '00:00',
        desc: str
    };
}

async function syncExpenseToCloud(expenseObj) {
    if (!expenseObj || !expenseObj.id || !supabaseClient || !navigator.onLine) return false;
    const idStr = String(expenseObj.id);
    if (getDeletedOrderIds().has(idStr)) return false;

    window.markOrderLocallyTouched(idStr);
    if (inFlightSyncPromises.has(idStr)) {
        return inFlightSyncPromises.get(idStr);
    }

    const syncPromise = (async () => {
        try {
            const packedDesc = packExpenseDescription(expenseObj.desc, expenseObj.time);
            const { error } = await supabaseClient.from('expenses').upsert({
                id: idStr,
                description: packedDesc,
                amount: Number(expenseObj.total) || 0
            });
            if (error) {
                console.warn('Lỗi đồng bộ chi tiền Supabase:', error.message);
                return false;
            } else {
                // F01: Xóa khỏi danh sách unsynced ngay khi đẩy thành công!
                window.markOrderLocallyTouched(idStr);
                removeUnsyncedOrderId(expenseObj.id);
                updateCloudStatus(true, 'Đang mở ca · Cloud');
                return true;
            }
        } catch (e) {
            console.warn('Lỗi mạng khi đồng bộ chi tiền:', e);
            return false;
        }
    })().finally(() => {
        inFlightSyncPromises.delete(idStr);
    });

    inFlightSyncPromises.set(idStr, syncPromise);
    return syncPromise;
}

// F17: QUẢN LÝ ĐỒNG BỘ THÊM / XÓA NGUYÊN LIỆU TÙY CHỈNH (OFFLINE-FIRST)
function getIdSetFromStorage(storageKey) {
    try {
        const list = JSON.parse(localStorage.getItem(storageKey) || '[]');
        return new Set(list.map(String));
    } catch (e) {
        return new Set();
    }
}

function addIdToStorage(storageKey, id, maxItems = 200) {
    try {
        const list = JSON.parse(localStorage.getItem(storageKey) || '[]');
        const strId = String(id);
        if (!list.includes(strId)) {
            list.push(strId);
            localStorage.setItem(storageKey, JSON.stringify(maxItems ? list.slice(-maxItems) : list));
        }
    } catch (e) {}
}

function removeIdFromStorage(storageKey, id) {
    try {
        const strId = String(id);
        const list = JSON.parse(localStorage.getItem(storageKey) || '[]').filter(item => String(item) !== strId);
        localStorage.setItem(storageKey, JSON.stringify(list));
    } catch (e) {}
}

window.markIngredientUnsynced = function (ingId) {
    if (!ingId) return;
    addIdToStorage('POS_UNSYNCED_INGREDIENTS', ingId, 200);
    removeIdFromStorage('POS_DELETED_INGREDIENTS', ingId);
    removeIdFromStorage('POS_PENDING_DELETE_INGREDIENTS', ingId);
};

// F17: XÓA NGUYÊN LIỆU KHỎI CLOUD KHI NGƯỜI DÙNG XÓA NGUYÊN LIỆU TÙY CHỈNH
window.deleteIngredientFromCloud = async function (ingId) {
    if (!ingId) return false;
    addIdToStorage('POS_DELETED_INGREDIENTS', ingId, 200);
    addIdToStorage('POS_PENDING_DELETE_INGREDIENTS', ingId, 200);
    removeIdFromStorage('POS_UNSYNCED_INGREDIENTS', ingId);

    if (!supabaseClient || !navigator.onLine) return false;
    try {
        const { error } = await supabaseClient.from('inventory').delete().eq('id', String(ingId));
        if (error) {
            console.warn('Lỗi xóa nguyên liệu trên Cloud:', error.message);
            return false;
        }
        removeIdFromStorage('POS_PENDING_DELETE_INGREDIENTS', ingId);
        return true;
    } catch (e) {
        console.warn('Lỗi mạng khi xóa nguyên liệu trên Cloud:', e);
        return false;
    }
};

async function flushPendingIngredientChanges() {
    if (!supabaseClient || !navigator.onLine) return;

    const pendingDeletes = getIdSetFromStorage('POS_PENDING_DELETE_INGREDIENTS');
    for (const ingId of pendingDeletes) {
        try {
            const { error } = await supabaseClient.from('inventory').delete().eq('id', String(ingId));
            if (!error) {
                removeIdFromStorage('POS_PENDING_DELETE_INGREDIENTS', ingId);
            }
        } catch (e) {
            console.warn('Lỗi đẩy lệnh xóa nguyên liệu lên Cloud:', e);
        }
    }

    const unsyncedIngs = getIdSetFromStorage('POS_UNSYNCED_INGREDIENTS');
    if (unsyncedIngs.size > 0) {
        const localKho = JSON.parse(localStorage.getItem('POS_KHO')) || {};
        await syncInventoryToCloud(localKho);
    }
}

// ĐỒNG BỘ TỒN KHO LÊN CLOUD
async function syncInventoryToCloud(kho) {
    if (!supabaseClient || !navigator.onLine) return false;
    try {
        const deletedIngIds = getIdSetFromStorage('POS_DELETED_INGREDIENTS');
        const rows = Object.values(kho)
            .filter(item => item && item.id && !String(item.id).startsWith('__META_') && !deletedIngIds.has(String(item.id)))
            .map(item => ({
                id: String(item.id),
                name: item.name,
                stock: Number(item.stock),
                unit: item.unit,
                updated_at: new Date().toISOString()
            }));
        if (rows.length === 0) return true;
        const { error } = await supabaseClient.from('inventory').upsert(rows);
        if (error) {
            console.warn('Lỗi đồng bộ kho Supabase:', error.message);
            return false;
        }
        localStorage.removeItem('POS_UNSYNCED_INGREDIENTS');
        return true;
    } catch (e) {
        console.warn('Lỗi mạng khi đồng bộ tồn kho:', e);
        return false;
    }
}

// NÚT ĐỒNG BỘ TOÀN BỘ DỮ LIỆU LOCAL LÊN CLOUD
window.syncAllToCloud = async function () {
    if (!supabaseClient) {
        alert('Chưa cấu hình hoặc không thể kết nối Supabase!');
        return;
    }
    if (typeof showToast === 'function') showToast('Đang đẩy dữ liệu lên Cloud...');

    try {
        // 1. Đẩy kho
        const kho = JSON.parse(localStorage.getItem('POS_KHO')) || {};
        await syncInventoryToCloud(kho);

        // 2. Đẩy Menu & Báo cáo tháng (F04, F10)
        await window.syncMenuToCloud();
        await window.syncRevenueHistoryToCloud();

        // 3. Đẩy các đơn & chi tiền
        const report = JSON.parse(localStorage.getItem('POS_BAOCAO')) || {};
        if (report.orders && report.orders.length > 0) {
            for (let o of report.orders) {
                if (o.isExpense) {
                    await syncExpenseToCloud(o);
                } else {
                    await syncOrderToCloud(o);
                }
            }
        }
        updateCloudStatus(true, 'Đang mở ca · Cloud');
        if (typeof showToast === 'function') showToast('Đẩy dữ liệu lên Cloud thành công!');
        else alert('Đẩy dữ liệu lên Cloud thành công!');
    } catch (e) {
        alert('Lỗi đẩy dữ liệu: ' + e.message);
    }
};

// ==========================================================================
// 2. KÉO DỮ LIỆU TỪ CLOUD VỀ MÁY (PULL & MERGE - THIẾT YẾU CHO NHIỀU MÁY)
// ==========================================================================

window.pullCloudData = async function (isSilent = false) {
    if (!supabaseClient || !navigator.onLine) return;
    // F03: Nếu đang đồng bộ mà có yêu cầu mới (VD: Realtime bắn liên tiếp), đánh dấu pendingPull để chạy lại ngay sau khi xong
    if (isSyncing) {
        pendingPull = true;
        return;
    }
    isSyncing = true;

    try {
        if (!isSilent && typeof showToast === 'function') {
            showToast('Đang tải dữ liệu từ Cloud...');
        }

        // Trước khi kéo Cloud, cố gắng đẩy các đơn/chi tiêu và thay đổi nguyên liệu đang chờ ở Local lên trước
        await flushUnsyncedOrdersToCloud();
        if (inFlightSyncPromises.size > 0) {
            await Promise.allSettled(Array.from(inFlightSyncPromises.values()));
        }
        await flushPendingIngredientChanges();

        const pullQueryStartTs = Date.now();

        // 1. Tải danh sách đơn hàng (F09: Nâng giới hạn lên 1000 đơn/ca để không bao giờ bị hụt tiền khi quán đông khách)
        const { data: cloudOrders, error: orderErr } = await supabaseClient
            .from('orders')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(1000);

        // 2. Tải danh sách chi tiền (F09: Nâng giới hạn lên 500 khoản chi/ca)
        const { data: cloudExpenses, error: expErr } = await supabaseClient
            .from('expenses')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(500);

        // 3. Tải tồn kho & Metadata (Báo cáo tháng + Menu)
        const { data: cloudInventory, error: invErr } = await supabaseClient
            .from('inventory')
            .select('*');

        if (orderErr) console.warn('Supabase pull orders warning:', orderErr.message);
        if (expErr) console.warn('Supabase pull expenses warning:', expErr.message);
        if (invErr) console.warn('Supabase pull inventory warning:', invErr.message);

        // XỬ LÝ METADATA TỪ BẢNG INVENTORY (F04: BÁO CÁO THÁNG, F06: MỐC CHỐT CA, F10: MENU)
        const realInventoryItems = [];
        if (Array.isArray(cloudInventory)) {
            for (const item of cloudInventory) {
                if (!item || !item.id) continue;
                if (item.id === CLOUD_META_HISTORY_ID) {
                    reconcileCloudRevenueHistory(item.name);
                } else if (item.id === CLOUD_META_MENU_ID) {
                    reconcileCloudMenu(item.name, Number(item.stock) || 0);
                } else if (item.id === CLOUD_META_SHIFT_ID) {
                    const cloudShiftTs = Number(item.stock) || Number(item.name) || 0;
                    const localShiftTs = getShiftStartTime();
                    if (cloudShiftTs > localShiftTs) {
                        localStorage.setItem('POS_SHIFT_START_TIME', String(cloudShiftTs));
                    }
                } else {
                    realInventoryItems.push(item);
                }
            }
        }

        // CẬP NHẬT BÁO CÁO & ĐƠN HÀNG LOCAL NẾU CÓ DỮ LIỆU CLOUD (Chỉ ghi đè phần tải thành công)
        const canReconcileOrders = !orderErr && Array.isArray(cloudOrders);
        const canReconcileExpenses = !expErr && Array.isArray(cloudExpenses);
        if (canReconcileOrders || canReconcileExpenses) {
            reconcileLocalReport(cloudOrders || [], cloudExpenses || [], {
                syncOrders: canReconcileOrders,
                syncExpenses: canReconcileExpenses,
                pullQueryStartTs
            });
        }

        // CẬP NHẬT TỒN KHO NẾU CÓ DỮ LIỆU CLOUD (F05 & F17 - BAO GỒM ĐỒNG BỘ XÓA NGUYÊN LIỆU TÙY CHỈNH)
        if (!invErr && realInventoryItems.length > 0) {
            let localKho = JSON.parse(localStorage.getItem('POS_KHO')) || {};
            const cloudInvIds = new Set();
            const deletedIngIds = getIdSetFromStorage('POS_DELETED_INGREDIENTS');
            const unsyncedIngIds = getIdSetFromStorage('POS_UNSYNCED_INGREDIENTS');
            const defaultIngIds = new Set(typeof KHO_MAC_DINH !== 'undefined' ? KHO_MAC_DINH.map(x => x.id) : []);

            realInventoryItems.forEach(item => {
                const itemId = String(item.id);
                cloudInvIds.add(itemId);
                if (deletedIngIds.has(itemId)) return;

                if (localKho[itemId]) {
                    localKho[itemId].stock = Number(item.stock);
                    localKho[itemId].name = item.name || localKho[itemId].name;
                    localKho[itemId].unit = item.unit || localKho[itemId].unit;
                } else {
                    localKho[itemId] = {
                        id: itemId,
                        name: item.name,
                        stock: Number(item.stock),
                        unit: item.unit
                    };
                }
            });

            // Xóa khỏi localKho các nguyên liệu tùy chỉnh đã bị xóa trên Cloud
            for (const k of Object.keys(localKho)) {
                if (!cloudInvIds.has(k) && !defaultIngIds.has(k) && !unsyncedIngIds.has(k)) {
                    delete localKho[k];
                }
            }

            localStorage.setItem('POS_KHO', JSON.stringify(localKho));
            if (typeof khoHienTai !== 'undefined') {
                // Xóa khỏi khoHienTai các nguyên liệu đã bị xóa ở máy khác
                for (const k of Object.keys(khoHienTai)) {
                    if (!localKho[k]) {
                        delete khoHienTai[k];
                    }
                }
                // Đồng bộ cả nguyên liệu mới thêm / cập nhật từ máy khác
                for (const k of Object.keys(localKho)) {
                    khoHienTai[k] = localKho[k];
                }
            }
        }

        // F05: BẮT BUỘC CẬP NHẬT KHO ẢO (updateVirtualStock) ĐỂ SỐ LY TRÊN MENU ĐỒNG BỘ CHÍNH XÁC!
        if (typeof updateVirtualStock === 'function') {
            updateVirtualStock();
        } else if (typeof renderMenu === 'function') {
            renderMenu();
        }
        if (typeof renderInventory === 'function') renderInventory();
        if (typeof renderAddIngredientSelect === 'function') renderAddIngredientSelect();

        updateCloudStatus(true, 'Đang mở ca · Cloud');

        const lastSyncEl = document.getElementById('cloud-last-sync');
        if (lastSyncEl) {
            lastSyncEl.textContent = `Lần đồng bộ gần nhất: ${new Date().toLocaleTimeString('vi-VN')}`;
        }

        if (!isSilent && typeof showToast === 'function') {
            showToast('Đồng bộ dữ liệu Cloud thành công!');
        }
    } catch (e) {
        console.warn('Lỗi khi kéo dữ liệu Cloud:', e);
        if (!isSilent) alert('Lỗi tải dữ liệu Cloud: ' + e.message);
    } finally {
        isSyncing = false;
        // F03: Nếu trong lúc đang tải có sự kiện Realtime mới đến, tự động tải lại ngay
        if (pendingPull) {
            pendingPull = false;
            window.pullCloudData(true);
        }
    }
};

// F04: HỢP NHẤT LỊCH SỬ BÁO CÁO THÁNG GIỮA CLOUD VÀ LOCAL
function reconcileCloudRevenueHistory(cloudHistoryJson) {
    try {
        if (!cloudHistoryJson) return;
        const cloudData = JSON.parse(cloudHistoryJson);
        if (!cloudData || typeof cloudData !== 'object') return;

        let localData = JSON.parse(localStorage.getItem('POS_REVENUE_HISTORY')) || {
            lastResetMonth: cloudData.lastResetMonth,
            lastResetYear: cloudData.lastResetYear,
            dailyRecords: {},
            migratedGross: true
        };

        // 2. Nếu Cloud vừa xóa trắng Báo cáo tháng (empty dailyRecords) và có timestamp mới hơn Local, hoặc hợp nhất từng ngày
        const cloudIsCleared = !cloudData.dailyRecords || Object.keys(cloudData.dailyRecords).length === 0;
        if (cloudData.lastResetYear === localData.lastResetYear && cloudData.lastResetMonth === localData.lastResetMonth) {
            if (cloudIsCleared) {
                localData.dailyRecords = {};
            } else {
                const mergedRecords = { ...(localData.dailyRecords || {}) };
                const cloudRecords = cloudData.dailyRecords || {};
                for (const dateKey of Object.keys(cloudRecords)) {
                    const cRec = cloudRecords[dateKey];
                    const lRec = mergedRecords[dateKey];
                    if (!lRec) {
                        mergedRecords[dateKey] = cRec;
                    } else {
                        const cCount = Number(cRec.chotCaCount) || 0;
                        const lCount = Number(lRec.chotCaCount) || 0;
                        if (cCount > lCount || (cCount === lCount && (Number(cRec.tongThu) || 0) > (Number(lRec.tongThu) || 0))) {
                            mergedRecords[dateKey] = cRec;
                        }
                    }
                }
                localData.dailyRecords = mergedRecords;
            }
        } else if (
            cloudData.lastResetYear > localData.lastResetYear ||
            (cloudData.lastResetYear === localData.lastResetYear && cloudData.lastResetMonth > localData.lastResetMonth)
        ) {
            localData = cloudData;
        }

        localStorage.setItem('POS_REVENUE_HISTORY', JSON.stringify(localData));
        if (typeof revenueHistory !== 'undefined' && revenueHistory) {
            revenueHistory.data = localData;
        }
    } catch (e) {
        console.warn('Lỗi hợp nhất Báo cáo tháng từ Cloud:', e);
    }
}

// F10: HỢP NHẤT MENU, GIÁ BÁN & CÔNG THỨC TỪ CLOUD
function reconcileCloudMenu(cloudMenuJson, cloudUpdatedAt) {
    try {
        if (!cloudMenuJson) return;
        const localUpdatedAt = Number(localStorage.getItem('POS_MENU_UPDATED_AT') || '0');
        if (cloudUpdatedAt > 0 && cloudUpdatedAt < localUpdatedAt) {
            return; // Bản local mới hơn
        }
        const parsedMenu = JSON.parse(cloudMenuJson);
        if (!Array.isArray(parsedMenu) || parsedMenu.length === 0) return;

        localStorage.setItem('POS_MENU', JSON.stringify(parsedMenu));
        if (cloudUpdatedAt > 0) {
            localStorage.setItem('POS_MENU_UPDATED_AT', String(cloudUpdatedAt));
        }
        if (typeof window.applySyncedMenu === 'function') {
            window.applySyncedMenu(parsedMenu);
        }
    } catch (e) {
        console.warn('Lỗi hợp nhất Menu từ Cloud:', e);
    }
}

// HÀM HỢP NHẤT VÀ TÍNH TOÁN LẠI BÁO CÁO DỰA TRÊN CLOUD & LOCAL
function reconcileLocalReport(cloudOrders, cloudExpenses, options = {}) {
    const syncOrders = options.syncOrders !== false;
    const syncExpenses = options.syncExpenses !== false;
    const pullQueryStartTs = Number(options.pullQueryStartTs) || Date.now();

    let report = JSON.parse(localStorage.getItem('POS_BAOCAO')) || {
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

    const orderMap = new Map();
    const unsyncedIds = getUnsyncedOrderIds();
    const deletedIds = getDeletedOrderIds();

    // Dọn dẹp các mốc bảo vệ cũ quá 60 giây
    const nowTs = Date.now();
    for (const [k, ts] of protectedLocalOrderIds.entries()) {
        if ((nowTs - ts) > 60000 && !inFlightSyncPromises.has(k)) {
            protectedLocalOrderIds.delete(k);
        }
    }

    // 1. Giữ lại những đơn tạo ở Local chưa kịp đẩy lên Cloud, đang đẩy dở, vừa chạm xong, hoặc phần Cloud đang lỗi mạng
    if (Array.isArray(report.orders)) {
        for (const o of report.orders) {
            const idStr = String(o.id);
            if (deletedIds.has(idStr)) continue;
            const isExpense = !!o.isExpense;
            const touchedAt = protectedLocalOrderIds.get(idStr) || 0;
            const isRecentlyTouched = touchedAt >= (pullQueryStartTs - 5000);
            const shouldKeepBecauseCloudUnavailable = (isExpense && !syncExpenses) || (!isExpense && !syncOrders);

            if (unsyncedIds.has(idStr) || inFlightSyncPromises.has(idStr) || isRecentlyTouched || shouldKeepBecauseCloudUnavailable) {
                orderMap.set(idStr, o);
            }
        }
    }

    // 2. Toàn bộ đơn hàng đang hiện diện trên bảng `orders` của Cloud là chuẩn xác tuyệt đối (Source of Truth)
    // F06: Bỏ bộ lọc `coTs < shiftStartTs` gây mất đơn khi đồng hồ 2 máy lệch nhau, vì khi Chốt Ca các đơn cũ đã bị xóa trên Cloud và đưa vào deletedIds
    if (syncOrders && Array.isArray(cloudOrders)) {
        for (const co of cloudOrders) {
            const idStr = String(co.id);
            if (deletedIds.has(idStr)) continue;

            const parsedItems = (typeof co.items === 'string') ? JSON.parse(co.items) : (co.items || []);
            // F08 & F12: Khôi phục paymentMethod và thông tin giảm giá từ _orderMeta nếu bảng orders thiếu cột payment_method
            const meta = extractOrderMetaFromItems(parsedItems, co.payment_method);

            orderMap.set(idStr, {
                id: isNaN(Number(co.id)) ? co.id : Number(co.id),
                time: co.order_time || (co.created_at ? window.formatOrderTimeHHMM(co.created_at) : '00:00'),
                total: Number(co.total) || 0,
                originalTotal: meta.originalTotal || Number(co.total) || 0,
                discountText: meta.discountText || '',
                discountAmount: meta.discountAmount || 0,
                paymentMethod: meta.paymentMethod,
                items: parsedItems,
                isExpense: false,
                createdAt: co.created_at || new Date().toISOString()
            });
            // Đã có trên Cloud -> Xóa khỏi danh sách unsynced & bảo vệ
            removeUnsyncedOrderId(idStr);
            if (!inFlightSyncPromises.has(idStr)) {
                protectedLocalOrderIds.delete(idStr);
            }
        }
    }

    // 3. Toàn bộ chi tiêu trên Cloud là chuẩn xác (F07: Giải nén đúng giờ chi HH:mm từ description)
    if (syncExpenses && Array.isArray(cloudExpenses)) {
        for (const ce of cloudExpenses) {
            const idStr = String(ce.id);
            if (deletedIds.has(idStr)) continue;

            const unpacked = unpackExpenseDescription(ce.description, ce.created_at);
            orderMap.set(idStr, {
                id: isNaN(Number(ce.id)) ? ce.id : Number(ce.id),
                time: unpacked.time,
                total: Number(ce.amount) || 0,
                desc: unpacked.desc,
                isExpense: true,
                createdAt: ce.created_at || new Date().toISOString()
            });
            removeUnsyncedOrderId(idStr);
            if (!inFlightSyncPromises.has(idStr)) {
                protectedLocalOrderIds.delete(idStr);
            }
        }
    }

    // 4. Sắp xếp đơn mới nhất lên đầu
    const mergedList = Array.from(orderMap.values()).sort((a, b) => {
        const idA = Number(a.id) || 0;
        const idB = Number(b.id) || 0;
        if (idA && idB) return idB - idA;
        return (new Date(b.createdAt || 0)) - (new Date(a.createdAt || 0));
    });

    // 5. Tính toán lại tổng thu, tổng ly, tổng chi và từng hình thức thanh toán trên TOÀN BỘ đơn của ca (F09: Không cắt cụt ở 100 đơn)
    let tongThu = 0;
    let tongLy = 0;
    let tongChi = 0;
    let tongTienMat = 0;
    let tongChuyenKhoan = 0;
    let tongNo = 0;
    let chiTietBan = {};

    for (const o of mergedList) {
        if (o.isExpense) {
            tongChi += (Number(o.total) || 0);
        } else {
            const orderTotal = Number(o.total) || 0;
            tongThu += orderTotal;
            const pMethod = o.paymentMethod || 'Tiền mặt';
            if (pMethod === 'Chuyển khoản') tongChuyenKhoan += orderTotal;
            else if (pMethod === 'Nợ') tongNo += orderTotal;
            else tongTienMat += orderTotal;

            if (Array.isArray(o.items)) {
                for (const it of o.items) {
                    const qty = Number(it.qty) || 1;
                    tongLy += qty;
                    const key = window.buildSalesDetailKey ? window.buildSalesDetailKey(it) : `${(it.item && it.item.name) ? it.item.name : 'Món khác'} - Size ${it.size || 'L'}`;
                    chiTietBan[key] = (chiTietBan[key] || 0) + qty;
                }
            }
        }
    }

    report.tongThu = tongThu;
    report.tongLy = tongLy;
    report.tongChi = tongChi;
    report.tongTienMat = tongTienMat;
    report.tongChuyenKhoan = tongChuyenKhoan;
    report.tongNo = tongNo;
    report.chiTietBan = chiTietBan;
    report.orders = mergedList.slice(0, 1000); // F09: Lưu tối đa 1000 giao dịch/ca

    localStorage.setItem('POS_BAOCAO', JSON.stringify(report));
}

// ==========================================================================
// 3. REALTIME SYNC (KẾT NỐI TỨC THÌ GIỮA ĐIỆN THOẠI & LAPTOP)
// ==========================================================================

function initRealtimeSync() {
    if (!supabaseClient || realtimeChannel) return;
    try {
        realtimeChannel = supabaseClient.channel('pos-realtime-channel')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, payload => {
                console.log('Realtime đơn hàng thay đổi:', payload);
                pullCloudData(true);
                if (payload.eventType === 'INSERT' && typeof showToast === 'function') {
                    const totalVal = payload.new && payload.new.total ? Number(payload.new.total).toLocaleString('vi-VN') + 'đ' : '';
                    showToast(`🔔 Có đơn hàng mới: ${totalVal}`);
                }
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory' }, payload => {
                console.log('Realtime tồn kho / cấu hình thay đổi:', payload);
                pullCloudData(true);
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, payload => {
                console.log('Realtime chi tiền thay đổi:', payload);
                pullCloudData(true);
            })
            .subscribe((status) => {
                isRealtimeSubscribed = (status === 'SUBSCRIBED');
                if (status === 'SUBSCRIBED') {
                    console.log('Supabase Realtime kết nối thành công.');
                    const lastSyncEl = document.getElementById('cloud-last-sync');
                    if (lastSyncEl) lastSyncEl.textContent = '🟢 Kết nối Realtime đang hoạt động trực tiếp';
                }
            });
    } catch (e) {
        console.warn('Realtime sync init warning:', e);
    }
}

// F02: ĐẨY CÁC ĐƠN & KHOẢN CHI TẠO LÚC OFFLINE LÊN CLOUD KHI CÓ MẠNG LẠI (CHỈ XÓA KHỎI UNSYNCED KHI THÀNH CÔNG)
async function flushUnsyncedOrdersToCloud() {
    if (!supabaseClient || !navigator.onLine) return;
    const unsyncedIds = getUnsyncedOrderIds();
    if (unsyncedIds.size === 0) return;

    const report = JSON.parse(localStorage.getItem('POS_BAOCAO')) || {};
    if (Array.isArray(report.orders)) {
        for (const o of report.orders) {
            if (unsyncedIds.has(String(o.id))) {
                if (o.isExpense) {
                    // syncExpenseToCloud sẽ tự gọi removeUnsyncedOrderId(o.id) chỉ khi đẩy thành công!
                    await syncExpenseToCloud(o);
                } else {
                    await syncOrderToCloud(o);
                }
            }
        }
    }
}

// TỰ ĐỘNG KÍCH HOẠT ĐỒNG BỘ
window.addEventListener('load', async () => {
    if (!navigator.onLine) {
        updateCloudStatus(false, 'Đang mở ca · Offline');
        return;
    }
    if (supabaseClient) {
        await flushUnsyncedOrdersToCloud();
        await pullCloudData(true);
        initRealtimeSync();
    }
});

// Kéo dữ liệu khi quay lại tab trình duyệt hoặc mở lại màn hình
window.addEventListener('focus', () => {
    if (supabaseClient && navigator.onLine) {
        pullCloudData(true);
    }
});

document.addEventListener('visibilitychange', () => {
    if (!document.hidden && supabaseClient && navigator.onLine) {
        pullCloudData(true);
    }
});

window.addEventListener('online', async () => {
    updateCloudStatus(true, 'Đang mở ca · Cloud');
    if (supabaseClient) {
        await flushUnsyncedOrdersToCloud();
        await pullCloudData(true);
        initRealtimeSync();
    }
});

window.addEventListener('offline', () => updateCloudStatus(false, 'Đang mở ca · Offline'));

// Đồng bộ dự phòng định kỳ mỗi 20 giây khi tab đang mở (đảm bảo 2 thiết bị luôn cập nhật kể cả khi Realtime bị gián đoạn)
setInterval(() => {
    if (!document.hidden && supabaseClient && navigator.onLine && !isSyncing) {
        pullCloudData(true);
    }
}, 20000);
