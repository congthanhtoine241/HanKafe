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

// ĐỒNG BỘ ĐƠN HÀNG LÊN CLOUD (TỰ HỒI PHỤC NẾU THIẾU CỘT PAYMENT_METHOD)
async function syncOrderToCloud(orderObj) {
    if (!supabaseClient || !navigator.onLine) return;
    try {
        let payload = {
            id: String(orderObj.id),
            order_time: orderObj.time,
            total: Number(orderObj.total),
            items: orderObj.items
        };
        if (orderObj.paymentMethod) {
            payload.payment_method = orderObj.paymentMethod;
        }

        let { error } = await supabaseClient.from('orders').upsert(payload);

        // Tự động hồi phục nếu cột payment_method chưa tồn tại trên Supabase
        if (error && error.message && error.message.toLowerCase().includes('payment_method')) {
            console.warn('Cột payment_method chưa có trên Supabase, đang lưu đơn không kèm cột này...');
            delete payload.payment_method;
            const retry = await supabaseClient.from('orders').upsert(payload);
            error = retry.error;
        }

        if (error) {
            console.warn('Lỗi đồng bộ đơn hàng Supabase:', error.message);
        } else {
            updateCloudStatus(true, 'Đang mở ca · Cloud');
            removeUnsyncedOrderId(orderObj.id);
            console.log('HanKafe: Đã đẩy đơn hàng lên Supabase ID:', orderObj.id);
        }
    } catch (e) {
        console.warn('Lỗi mạng khi đồng bộ đơn hàng:', e);
    }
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
            localStorage.setItem('POS_DELETED_ORDERS', JSON.stringify(list.slice(-300)));
        }
    } catch (e) {}
};

// MỐC THỜI GIAN MỞ CA HIỆN TẠI (TRÁNH KÉO ĐƠN CA CŨ ĐÃ CHỐT VỀ LẠI CA MỚI)
function getShiftStartTime() {
    const val = Number(localStorage.getItem('POS_SHIFT_START_TIME') || '0');
    return isNaN(val) ? 0 : val;
}

window.markShiftClosedNow = async function (ordersToClear = []) {
    const nowTs = Date.now();
    localStorage.setItem('POS_SHIFT_START_TIME', String(nowTs));
    if (Array.isArray(ordersToClear)) {
        ordersToClear.forEach(o => {
            if (o && o.id) addDeletedOrderId(o.id);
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
    if (!supabaseClient || !navigator.onLine) return { success: true };

    const targetTable = isExpense ? 'expenses' : 'orders';
    const numId = Number(orderId);
    const safeId = isNaN(numId) ? String(orderId) : numId;

    try {
        let { error } = await supabaseClient.from(targetTable).delete().eq('id', safeId);
        // Nếu thất bại do kiểu dữ liệu, thử lại dạng chuỗi / số đảo ngược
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

// ĐỒNG BỘ CHI TIỀN LÊN CLOUD
async function syncExpenseToCloud(expenseObj) {
    if (!supabaseClient || !navigator.onLine) return;
    try {
        const { error } = await supabaseClient.from('expenses').upsert({
            id: String(expenseObj.id),
            description: expenseObj.desc || 'Chi tiền',
            amount: Number(expenseObj.total) || 0
        });
        if (error) console.warn('Lỗi đồng bộ chi tiền Supabase:', error.message);
    } catch (e) {
        console.warn('Lỗi mạng khi đồng bộ chi tiền:', e);
    }
}

// ĐỒNG BỘ TỒN KHO LÊN CLOUD
async function syncInventoryToCloud(kho) {
    if (!supabaseClient || !navigator.onLine) return;
    try {
        const rows = Object.values(kho).map(item => ({
            id: String(item.id),
            name: item.name,
            stock: Number(item.stock),
            unit: item.unit,
            updated_at: new Date().toISOString()
        }));
        const { error } = await supabaseClient.from('inventory').upsert(rows);
        if (error) console.warn('Lỗi đồng bộ kho Supabase:', error.message);
    } catch (e) {
        console.warn('Lỗi mạng khi đồng bộ tồn kho:', e);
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

        // 2. Đẩy các đơn & chi tiền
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
    if (!supabaseClient || !navigator.onLine || isSyncing) return;
    isSyncing = true;

    try {
        if (!isSilent && typeof showToast === 'function') {
            showToast('Đang tải dữ liệu từ Cloud...');
        }

        // 1. Tải danh sách đơn hàng
        const { data: cloudOrders, error: orderErr } = await supabaseClient
            .from('orders')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(100);

        // 2. Tải danh sách chi tiền
        const { data: cloudExpenses, error: expErr } = await supabaseClient
            .from('expenses')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(50);

        // 3. Tải tồn kho
        const { data: cloudInventory, error: invErr } = await supabaseClient
            .from('inventory')
            .select('*');

        if (orderErr) console.warn('Supabase pull orders warning:', orderErr.message);
        if (expErr) console.warn('Supabase pull expenses warning:', expErr.message);
        if (invErr) console.warn('Supabase pull inventory warning:', invErr.message);

        // CẬP NHẬT BÁO CÁO & ĐƠN HÀNG LOCAL NẾU CÓ DỮ LIỆU CLOUD
        if (Array.isArray(cloudOrders) || Array.isArray(cloudExpenses)) {
            reconcileLocalReport(cloudOrders || [], cloudExpenses || []);
        }

        // CẬP NHẬT TỒN KHO NẾU CÓ DỮ LIỆU CLOUD
        if (Array.isArray(cloudInventory) && cloudInventory.length > 0) {
            let localKho = JSON.parse(localStorage.getItem('POS_KHO')) || {};
            cloudInventory.forEach(item => {
                if (localKho[item.id]) {
                    localKho[item.id].stock = Number(item.stock);
                } else {
                    localKho[item.id] = {
                        id: item.id,
                        name: item.name,
                        stock: Number(item.stock),
                        unit: item.unit
                    };
                }
            });
            localStorage.setItem('POS_KHO', JSON.stringify(localKho));
            if (typeof khoHienTai !== 'undefined') {
                Object.assign(khoHienTai, localKho);
            }
        }

        // Cập nhật giao diện lập tức
        if (typeof renderInventory === 'function') renderInventory();
        if (typeof renderMenu === 'function') renderMenu();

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
    }
};

// HÀM HỢP NHẤT VÀ TÍNH TOÁN LẠI BÁO CÁO DỰA TRÊN CLOUD & LOCAL
function reconcileLocalReport(cloudOrders, cloudExpenses) {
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
    const shiftStartTs = getShiftStartTime();

    // 1. Chỉ giữ lại những đơn tạo lúc offline chưa kịp đẩy lên Cloud (và chưa bị xóa / thuộc ca hiện tại)
    if (Array.isArray(report.orders)) {
        for (const o of report.orders) {
            const idStr = String(o.id);
            if (deletedIds.has(idStr)) continue;
            const orderTs = Number(o.id) || (o.createdAt ? new Date(o.createdAt).getTime() : 0);
            if (shiftStartTs > 0 && orderTs > 0 && orderTs < shiftStartTs) continue;
            if (unsyncedIds.has(idStr)) {
                orderMap.set(idStr, o);
            }
        }
    }

    // 2. Toàn bộ đơn hàng trên Cloud là chuẩn xác tuyệt đối (Source of Truth)
    if (Array.isArray(cloudOrders)) {
        for (const co of cloudOrders) {
            const idStr = String(co.id);
            if (deletedIds.has(idStr)) continue;
            const coTs = Number(co.id) || (co.created_at ? new Date(co.created_at).getTime() : 0);
            if (shiftStartTs > 0 && coTs > 0 && coTs < shiftStartTs) continue;

            const parsedItems = (typeof co.items === 'string') ? JSON.parse(co.items) : (co.items || []);
            orderMap.set(idStr, {
                id: isNaN(Number(co.id)) ? co.id : Number(co.id),
                time: co.order_time || (co.created_at ? new Date(co.created_at).toLocaleTimeString('vi-VN') : '00:00:00'),
                total: Number(co.total) || 0,
                paymentMethod: co.payment_method || 'Tiền mặt',
                items: parsedItems,
                isExpense: false,
                createdAt: co.created_at || new Date().toISOString()
            });
            // Đã có trên Cloud -> Xóa khỏi danh sách unsynced
            removeUnsyncedOrderId(idStr);
        }
    }

    // 3. Toàn bộ chi tiêu trên Cloud là chuẩn xác
    if (Array.isArray(cloudExpenses)) {
        for (const ce of cloudExpenses) {
            const idStr = String(ce.id);
            if (deletedIds.has(idStr)) continue;
            const ceTs = Number(ce.id) || (ce.created_at ? new Date(ce.created_at).getTime() : 0);
            if (shiftStartTs > 0 && ceTs > 0 && ceTs < shiftStartTs) continue;

            orderMap.set(idStr, {
                id: isNaN(Number(ce.id)) ? ce.id : Number(ce.id),
                time: ce.created_at ? new Date(ce.created_at).toLocaleTimeString('vi-VN') : '00:00:00',
                total: Number(ce.amount) || 0,
                desc: ce.description || 'Chi tiêu',
                isExpense: true,
                createdAt: ce.created_at || new Date().toISOString()
            });
            removeUnsyncedOrderId(idStr);
        }
    }

    // 4. Sắp xếp đơn mới nhất lên đầu
    const mergedList = Array.from(orderMap.values()).sort((a, b) => {
        const idA = Number(a.id) || 0;
        const idB = Number(b.id) || 0;
        if (idA && idB) return idB - idA;
        return (new Date(b.createdAt || 0)) - (new Date(a.createdAt || 0));
    });

    // 5. Tính toán lại tổng thu, tổng ly, tổng chi và từng hình thức thanh toán
    let tongThu = 0;
    let tongLy = 0;
    let tongChi = 0;
    let tongTienMat = 0;
    let tongChuyenKhoan = 0;
    let tongNo = 0;
    let chiTietBan = {};

    for (const o of mergedList) {
        if (o.isExpense) {
            tongChi += (o.total || 0);
        } else {
            tongThu += (o.total || 0);
            const pMethod = o.paymentMethod || 'Tiền mặt';
            if (pMethod === 'Chuyển khoản') tongChuyenKhoan += (o.total || 0);
            else if (pMethod === 'Nợ') tongNo += (o.total || 0);
            else tongTienMat += (o.total || 0);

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
    report.orders = mergedList.slice(0, 100);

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
                console.log('Realtime tồn kho thay đổi:', payload);
                pullCloudData(true);
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, payload => {
                console.log('Realtime chi tiền thay đổi:', payload);
                pullCloudData(true);
            })
            .subscribe((status) => {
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

// ĐẨY CÁC ĐƠN TẠO LÚC OFFLINE LÊN CLOUD KHI CÓ MẠNG LẠI
async function flushUnsyncedOrdersToCloud() {
    if (!supabaseClient || !navigator.onLine) return;
    const unsyncedIds = getUnsyncedOrderIds();
    if (unsyncedIds.size === 0) return;

    const report = JSON.parse(localStorage.getItem('POS_BAOCAO')) || {};
    if (Array.isArray(report.orders)) {
        for (const o of report.orders) {
            if (unsyncedIds.has(String(o.id))) {
                if (o.isExpense) {
                    await syncExpenseToCloud(o);
                    removeUnsyncedOrderId(o.id);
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
