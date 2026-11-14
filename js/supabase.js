// ==========================================================================
// HANKAFE - SUPABASE CLOUD SYNC MODULE (OFFLINE-FIRST HYBRID)
// ==========================================================================

const SUPABASE_URL = (typeof SUPABASE_CONFIG !== 'undefined' && SUPABASE_CONFIG.url)
    ? SUPABASE_CONFIG.url
    : (localStorage.getItem('POS_SUPABASE_URL') || '');

const SUPABASE_KEY = (typeof SUPABASE_CONFIG !== 'undefined' && SUPABASE_CONFIG.key)
    ? SUPABASE_CONFIG.key
    : (localStorage.getItem('POS_SUPABASE_KEY') || '');

let supabaseClient = null;
let isCloudConnected = false;

try {
    if (typeof supabase !== 'undefined' && supabase.createClient && SUPABASE_URL && SUPABASE_KEY) {
        supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
        isCloudConnected = true;
        console.log('HanKafe: Supabase client initialized successfully.');
    }
} catch (e) {
    console.warn('HanKafe: Supabase initialization error:', e);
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
            cloudStatusText.textContent = text || 'Đang hoạt động offline trên máy';
        }
    }
}

// ĐỒNG BỘ ĐƠN HÀNG LÊN CLOUD
async function syncOrderToCloud(orderObj) {
    if (!supabaseClient || !navigator.onLine) return;
    try {
        const { error } = await supabaseClient.from('orders').upsert({
            id: orderObj.id,
            order_time: orderObj.time,
            total: orderObj.total,
            payment_method: orderObj.paymentMethod || 'Tiền mặt',
            items: orderObj.items
        });
        if (error) {
            console.warn('Lỗi đồng bộ đơn hàng Supabase:', error.message);
        } else {
            updateCloudStatus(true, 'Đang mở ca · Cloud');
        }
    } catch (e) {
        console.warn('Lỗi mạng khi đồng bộ đơn hàng:', e);
    }
}

// HỦY ĐƠN TRÊN CLOUD
async function voidOrderFromCloud(orderId) {
    if (!supabaseClient || !navigator.onLine) return;
    try {
        const { error } = await supabaseClient.from('orders').delete().eq('id', orderId);
        if (error) console.warn('Lỗi xóa đơn Supabase:', error.message);
    } catch (e) {
        console.warn('Lỗi mạng khi xóa đơn:', e);
    }
}

// ĐỒNG BỘ CHI TIỀN LÊN CLOUD
async function syncExpenseToCloud(expenseObj) {
    if (!supabaseClient || !navigator.onLine) return;
    try {
        const { error } = await supabaseClient.from('expenses').upsert({
            id: expenseObj.id,
            description: expenseObj.desc,
            amount: expenseObj.total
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
            id: item.id,
            name: item.name,
            stock: item.stock,
            unit: item.unit,
            updated_at: new Date().toISOString()
        }));
        const { error } = await supabaseClient.from('inventory').upsert(rows);
        if (error) console.warn('Lỗi đồng bộ kho Supabase:', error.message);
    } catch (e) {
        console.warn('Lỗi mạng khi đồng bộ tồn kho:', e);
    }
}

// NÚT ĐỒNG BỘ THỦ CÔNG (ĐỒNG BỘ TOÀN BỘ)
window.syncAllToCloud = async function () {
    if (!supabaseClient) {
        alert('Chưa thể kết nối tới Supabase! Vui lòng kiểm tra lại mạng.');
        return;
    }
    if (typeof showToast === 'function') showToast('Đang đồng bộ dữ liệu lên Cloud...');
    
    try {
        // 1. Đồng bộ kho
        const kho = JSON.parse(localStorage.getItem('POS_KHO')) || {};
        await syncInventoryToCloud(kho);

        // 2. Đồng bộ các đơn hàng hiện có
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
        if (typeof showToast === 'function') showToast('Đồng bộ Supabase thành công!');
        else alert('Đồng bộ Supabase thành công!');
    } catch (e) {
        alert('Lỗi đồng bộ: ' + e.message);
    }
};

// TỰ ĐỘNG KIỂM TRA KẾT NỐI KHI MỞ APP
window.addEventListener('load', async () => {
    if (!navigator.onLine) {
        updateCloudStatus(false, 'Đang mở ca · Offline');
        return;
    }
    if (supabaseClient) {
        try {
            const { error } = await supabaseClient.from('inventory').select('id').limit(1);
            if (!error) {
                updateCloudStatus(true, 'Đang mở ca · Cloud');
            } else {
                console.warn('Supabase ping info:', error.message);
                updateCloudStatus(true, 'Đang mở ca · Cloud');
            }
        } catch (e) {
            updateCloudStatus(false, 'Đang mở ca · Offline');
        }
    }
});

window.addEventListener('online', () => updateCloudStatus(true, 'Đang mở ca · Cloud'));
window.addEventListener('offline', () => updateCloudStatus(false, 'Đang mở ca · Offline'));
