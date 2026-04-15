/* ============================================================
   TradeLog - 交易日志应用
   ============================================================ */

// ===== CONSTANTS =====
var EMOTIONS = {
    calm:      { emoji: '😌', label: '冷静' },
    confident: { emoji: '😊', label: '自信' },
    anxious:   { emoji: '😰', label: '焦虑' },
    fear:      { emoji: '😨', label: '恐惧' },
    greedy:    { emoji: '🤑', label: '贪婪' },
    impulsive: { emoji: '😤', label: '冲动' },
    hesitant:  { emoji: '😣', label: '犹豫' }
};

// ===== APP STATE =====
var currentUser = null;
var trades = [];
var reviews = [];
var ideas = [];
var deleteTargetId = null;
var deleteTargetType = null;
var selectedDirection = 'long';
var selectedEmotion = '';
var selectedMood = 0;
var pendingImages = []; // 复盘编辑时暂存的图片（base64 数组）

// ===== UTILITY FUNCTIONS =====

function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2, 9);
}

async function hashPassword(password) {
    var encoder = new TextEncoder();
    var data = encoder.encode(password + '_tradelog_salt_2024');
    var hash = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hash)).map(function(b) { return b.toString(16).padStart(2, '0'); }).join('');
}

function formatNumber(n, decimals) {
    if (decimals === undefined) decimals = 2;
    if (n === null || n === undefined || isNaN(n)) return '--';
    var sign = n > 0 ? '+' : '';
    return sign + n.toFixed(decimals);
}

function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' +
        String(d.getMonth() + 1).padStart(2, '0') + '-' +
        String(d.getDate()).padStart(2, '0');
}

function escapeHtml(str) {
    var div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

function showToast(message, type) {
    if (!type) type = 'info';
    var container = document.getElementById('toast-container');
    var toast = document.createElement('div');
    toast.className = 'toast ' + type;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(function() {
        toast.classList.add('fade-out');
        setTimeout(function() { toast.remove(); }, 300);
    }, 2500);
}

// ===== IMPORT PARSER =====

function stripInvisibles(s) {
    // 去除常见不可见控制字符：零宽空格、BOM、双向控制符(LRM/RLM/LRE/RLE/PDF/LRO/RLO/LRI/RLI/FSI/PDI)
    return String(s).replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '');
}

function parseNumber(str) {
    if (str === null || str === undefined) return NaN;
    var s = stripInvisibles(str).trim();
    if (!s || s === '-' || s === '—') return NaN;
    // 去掉逗号、空格、USD等单位
    var cleaned = s.replace(/,/g, '').replace(/\s+/g, '').replace(/USD/gi, '');
    // 严格匹配数字（避免 parseFloat 宽松解析 "4月15日" 为 4）
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return NaN;
    var n = parseFloat(cleaned);
    return isNaN(n) ? NaN : n;
}

function parseChineseDate(str) {
    if (!str) return null;
    str = stripInvisibles(str);
    // 支持 "4月13日 12:37:14"、"4月13日"、"2024-04-13"、"2024/4/13" 等
    var iso = str.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (iso) {
        return iso[1] + '-' + String(iso[2]).padStart(2, '0') + '-' + String(iso[3]).padStart(2, '0');
    }
    var cn = str.match(/(\d{1,2})月(\d{1,2})日/);
    if (cn) {
        var year = new Date().getFullYear();
        return year + '-' + String(cn[1]).padStart(2, '0') + '-' + String(cn[2]).padStart(2, '0');
    }
    return null;
}

function isTypeField(s) {
    if (!s) return false;
    return /^(卖单|买单|sell|buy|short|long)$/i.test(stripInvisibles(s).trim());
}

function parseRecordFromFields(fields, defaultSymbol) {
    // fields: array of strings representing one trade record
    // 找订单类型所在位置
    var typeIdx = -1;
    for (var i = 0; i < fields.length; i++) {
        if (isTypeField(fields[i])) { typeIdx = i; break; }
    }
    if (typeIdx < 0) return { valid: false, reason: '找不到订单类型(买单/卖单)', raw: fields.join(' | ') };

    var direction = /卖|sell|short/i.test(fields[typeIdx]) ? 'short' : 'long';

    // 品种：typeIdx 之前的非数字非日期字段
    var symbol = defaultSymbol || '';
    if (typeIdx > 0) {
        for (var i = typeIdx - 1; i >= 0; i--) {
            var v = fields[i];
            if (v && !parseChineseDate(v) && isNaN(parseNumber(v)) && !/^(止损|止盈|手动|平仓|多单|空单|-)$/i.test(stripInvisibles(v))) {
                symbol = stripInvisibles(v).trim(); break;
            }
        }
    }

    var after = fields.slice(typeIdx + 1);

    // 以第一个日期字段为分界：日期前是 [手数, 开仓价, 平仓价, 止盈, 止损, 订单号...]，日期后是 [隔夜利息, 原因, 盈亏]
    var firstDateInAfter = -1;
    for (var i = 0; i < after.length; i++) {
        if (parseChineseDate(after[i])) { firstDateInAfter = i; break; }
    }
    var beforeDatePart = firstDateInAfter >= 0 ? after.slice(0, firstDateInAfter) : after;
    var afterDatePart = firstDateInAfter >= 0 ? after.slice(firstDateInAfter) : [];

    function pickNumbers(arr) {
        var out = [];
        for (var i = 0; i < arr.length; i++) {
            var n = parseNumber(arr[i]);
            if (!isNaN(n)) out.push(n);
        }
        return out;
    }

    var priceNums = pickNumbers(beforeDatePart);
    var postNums = pickNumbers(afterDatePart);

    if (priceNums.length < 3) return { valid: false, reason: '数字字段不足(需要手数/开仓价/平仓价)', raw: fields.join(' | ') };

    // 日期
    var date = null;
    for (var i = 0; i < fields.length; i++) {
        var d = parseChineseDate(fields[i]);
        if (d) { date = d; break; }
    }
    if (!date) date = todayStr();

    var size = priceNums[0];
    var entryPrice = priceNums[1];
    var exitPrice = priceNums[2];

    // 盈亏：优先使用日期后最后一个数字（通常是真实盈亏）
    var reportedPnl = postNums.length > 0 ? postNums[postNums.length - 1] : NaN;
    var pnl = !isNaN(reportedPnl) ? reportedPnl : calculatePnl(direction, entryPrice, exitPrice, size);

    // 自校正：若默认的 entry/exit 算出的 pnl 与报告值不符，尝试 priceNums 中其它成对组合
    if (!isNaN(reportedPnl) && priceNums.length >= 3) {
        var tol = Math.max(0.5, Math.abs(reportedPnl) * 0.05);
        var current = calculatePnl(direction, entryPrice, exitPrice, size);
        if (Math.abs(current - reportedPnl) > tol) {
            // 价格候选：排除 size(priceNums[0]) 和可能的订单号（大整数）
            var candidates = [];
            for (var i = 1; i < priceNums.length; i++) {
                var v = priceNums[i];
                if (Number.isInteger(v) && Math.abs(v) >= 1e6) continue;
                candidates.push(v);
            }
            var bestA = entryPrice, bestB = exitPrice, bestDiff = Math.abs(current - reportedPnl);
            for (var a = 0; a < candidates.length; a++) {
                for (var b = 0; b < candidates.length; b++) {
                    if (a === b) continue;
                    var test = calculatePnl(direction, candidates[a], candidates[b], size);
                    var diff = Math.abs(test - reportedPnl);
                    if (diff < bestDiff) {
                        bestDiff = diff; bestA = candidates[a]; bestB = candidates[b];
                    }
                }
            }
            entryPrice = bestA;
            exitPrice = bestB;
        }
    }

    if (!symbol || isNaN(entryPrice) || isNaN(exitPrice) || isNaN(size)) {
        return { valid: false, reason: '关键字段缺失', raw: fields.join(' | ') };
    }

    return {
        valid: true,
        data: {
            symbol: symbol,
            direction: direction,
            size: size,
            entryPrice: entryPrice,
            exitPrice: exitPrice,
            pnl: pnl,
            date: date,
            emotion: 'calm',
            note: ''
        }
    };
}

function parseImportText(text, defaultSymbol) {
    var results = [];
    if (!text) return results;

    // 统一处理：把文本按换行和Tab切成 token，保留单空格（以便"4月15日 09:56:12"不被拆开）
    var tokens = [];
    text.split(/\r?\n/).forEach(function(line) {
        line.split('\t').forEach(function(part) {
            var t = part.trim();
            if (t.length > 0) tokens.push(t);
        });
    });

    if (tokens.length === 0) return results;

    // 找出所有"买单/卖单"位置，作为每条记录的锚点
    var markers = [];
    for (var i = 0; i < tokens.length; i++) {
        if (isTypeField(tokens[i])) markers.push(i);
    }

    if (markers.length === 0) {
        results.push({ valid: false, reason: '无法识别记录(找不到买单/卖单)', raw: tokens.slice(0, 15).join(' | ') });
        return results;
    }

    function isSymbolLike(tok) {
        if (!tok) return false;
        if (isTypeField(tok)) return false;
        if (parseChineseDate(tok)) return false;
        if (!isNaN(parseNumber(tok))) return false;
        // 排除常见非品种文本
        if (/^(止损|止盈|手动|平仓|多单|空单|-)$/i.test(tok)) return false;
        return true;
    }

    // 按 marker 分段。策略：
    // 记录 m 的范围 = [start_m, start_{m+1})
    // start_m = markers[m] 前面若紧挨着一个"品种样"token，则从它开始；否则从 markers[m] 开始
    // 同时确保 start_m > 上一条记录的结束边界
    var starts = [];
    for (var m = 0; m < markers.length; m++) {
        var markerIdx = markers[m];
        var prevBoundary = (m === 0) ? -1 : markers[m - 1];
        var s = markerIdx;
        if (markerIdx - 1 > prevBoundary && isSymbolLike(tokens[markerIdx - 1])) {
            s = markerIdx - 1;
        }
        starts.push(s);
    }

    for (var m = 0; m < markers.length; m++) {
        var recStart = starts[m];
        var recEnd = (m === markers.length - 1) ? tokens.length : starts[m + 1];
        var fields = tokens.slice(recStart, recEnd);
        if (fields.length === 0) continue;
        results.push(parseRecordFromFields(fields, defaultSymbol));
    }

    return results;
}

function renderImportPreview(results) {
    var el = document.getElementById('import-preview');
    var statusEl = document.getElementById('import-status');
    var confirmBtn = document.getElementById('import-confirm-btn');

    if (results.length === 0) {
        el.innerHTML = '';
        statusEl.textContent = '';
        confirmBtn.disabled = true;
        return;
    }

    var validCount = results.filter(function(r) { return r.valid; }).length;
    var invalidCount = results.length - validCount;

    statusEl.textContent = '共 ' + results.length + ' 条，有效 ' + validCount + ' 条' +
        (invalidCount > 0 ? '，无效 ' + invalidCount + ' 条' : '');
    confirmBtn.disabled = validCount === 0;

    var rowsHtml = results.map(function(r, idx) {
        if (!r.valid) {
            return '<tr class="invalid"><td colspan="7">⚠ ' + (r.reason || '无法解析') + '：' + escapeHtml(r.raw.substring(0, 60)) + '</td></tr>';
        }
        var d = r.data;
        return '<tr>' +
            '<td>' + d.date + '</td>' +
            '<td>' + escapeHtml(d.symbol) + '</td>' +
            '<td>' + (d.direction === 'long' ? '做多' : '做空') + '</td>' +
            '<td>' + d.entryPrice + '</td>' +
            '<td>' + d.exitPrice + '</td>' +
            '<td>' + d.size + '</td>' +
            '<td class="' + (d.pnl >= 0 ? 'pnl-positive' : 'pnl-negative') + '">' + formatNumber(d.pnl) + '</td>' +
        '</tr>';
    }).join('');

    el.innerHTML = '<table><thead><tr><th>日期</th><th>品种</th><th>方向</th><th>开仓价</th><th>平仓价</th><th>规模</th><th>盈亏</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>';
}

var parsedImportResults = [];

function openImportModal() {
    document.getElementById('import-textarea').value = '';
    document.getElementById('import-preview').innerHTML = '';
    document.getElementById('import-status').textContent = '';
    document.getElementById('import-confirm-btn').disabled = true;
    parsedImportResults = [];
    document.getElementById('import-modal').classList.remove('hidden');
}

function closeImportModal() {
    document.getElementById('import-modal').classList.add('hidden');
}

function compressImage(file, maxWidth, quality) {
    if (!maxWidth) maxWidth = 1200;
    if (!quality) quality = 0.8;
    return new Promise(function(resolve, reject) {
        var reader = new FileReader();
        reader.onload = function(e) {
            var img = new Image();
            img.onload = function() {
                var canvas = document.createElement('canvas');
                var w = img.width, h = img.height;
                if (w > maxWidth) {
                    h = h * (maxWidth / w);
                    w = maxWidth;
                }
                canvas.width = w;
                canvas.height = h;
                var ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', quality));
            };
            img.onerror = reject;
            img.src = e.target.result;
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

function renderImagePreviews() {
    var listEl = document.getElementById('image-preview-list');
    if (!listEl) return;
    listEl.innerHTML = pendingImages.map(function(src, idx) {
        return '<div class="image-preview-item">' +
            '<img src="' + src + '" alt="preview">' +
            '<button type="button" class="image-preview-remove" onclick="removePendingImage(' + idx + ')">&times;</button>' +
        '</div>';
    }).join('');
}

window.removePendingImage = function(idx) {
    pendingImages.splice(idx, 1);
    renderImagePreviews();
};

function calculatePnl(direction, entryPrice, exitPrice, size) {
    if (direction === 'long') {
        return (exitPrice - entryPrice) * size;
    } else {
        return (entryPrice - exitPrice) * size;
    }
}

// ===== AUTH FUNCTIONS =====

function getUsers() {
    return JSON.parse(localStorage.getItem('tradelog_users') || '[]');
}

function saveUsers(users) {
    localStorage.setItem('tradelog_users', JSON.stringify(users));
}

async function doLogin(username, password) {
    var users = getUsers();
    var hash = await hashPassword(password);
    var user = users.find(function(u) { return u.username === username && u.passwordHash === hash; });
    if (!user) return false;
    currentUser = username;
    localStorage.setItem('tradelog_current_user', username);
    return true;
}

async function doRegister(username, password) {
    var users = getUsers();
    if (users.find(function(u) { return u.username === username; })) return false;
    var hash = await hashPassword(password);
    users.push({ username: username, passwordHash: hash });
    saveUsers(users);
    currentUser = username;
    localStorage.setItem('tradelog_current_user', username);
    return true;
}

function doLogout() {
    currentUser = null;
    localStorage.removeItem('tradelog_current_user');
    trades = [];
    reviews = [];
    document.getElementById('auth-screen').classList.remove('hidden');
    document.getElementById('app').classList.add('hidden');
}

function checkAuth() {
    var saved = localStorage.getItem('tradelog_current_user');
    if (saved) {
        var users = getUsers();
        if (users.find(function(u) { return u.username === saved; })) {
            currentUser = saved;
            return true;
        }
    }
    return false;
}

// ===== DATA STORAGE =====

function loadTrades() {
    trades = JSON.parse(localStorage.getItem('tradelog_trades_' + currentUser) || '[]');
}

function saveTrades() {
    localStorage.setItem('tradelog_trades_' + currentUser, JSON.stringify(trades));
}

function loadReviews() {
    reviews = JSON.parse(localStorage.getItem('tradelog_reviews_' + currentUser) || '[]');
}

function saveReviews() {
    localStorage.setItem('tradelog_reviews_' + currentUser, JSON.stringify(reviews));
}

function loadIdeas() {
    ideas = JSON.parse(localStorage.getItem('tradelog_ideas_' + currentUser) || '[]');
}

function saveIdeas() {
    localStorage.setItem('tradelog_ideas_' + currentUser, JSON.stringify(ideas));
}

// ===== STATISTICS =====

function calculateStats() {
    if (trades.length === 0) {
        return { total: 0, winRate: 0, totalPnl: 0, avgPnl: 0, profitFactor: 0, maxWin: 0, maxLoss: 0, days: 0 };
    }
    var wins = trades.filter(function(t) { return t.pnl > 0; });
    var losses = trades.filter(function(t) { return t.pnl < 0; });
    var totalPnl = trades.reduce(function(s, t) { return s + t.pnl; }, 0);
    var avgWin = wins.length > 0 ? wins.reduce(function(s, t) { return s + t.pnl; }, 0) / wins.length : 0;
    var avgLoss = losses.length > 0 ? Math.abs(losses.reduce(function(s, t) { return s + t.pnl; }, 0) / losses.length) : 0;

    return {
        total: trades.length,
        winRate: wins.length / trades.length * 100,
        totalPnl: totalPnl,
        avgPnl: totalPnl / trades.length,
        profitFactor: avgLoss > 0 ? avgWin / avgLoss : (avgWin > 0 ? Infinity : 0),
        maxWin: wins.length > 0 ? Math.max.apply(null, wins.map(function(t) { return t.pnl; })) : 0,
        maxLoss: losses.length > 0 ? Math.min.apply(null, losses.map(function(t) { return t.pnl; })) : 0,
        days: new Set(trades.map(function(t) { return t.date; })).size
    };
}

function getEmotionStats() {
    var stats = {};
    for (var key in EMOTIONS) {
        stats[key] = { total: 0, wins: 0, totalPnl: 0 };
    }
    trades.forEach(function(t) {
        if (stats[t.emotion]) {
            stats[t.emotion].total++;
            if (t.pnl > 0) stats[t.emotion].wins++;
            stats[t.emotion].totalPnl += t.pnl;
        }
    });
    return stats;
}

// ===== CHART DRAWING =====

function setupCanvas(canvas) {
    var dpr = window.devicePixelRatio || 1;
    var rect = canvas.parentElement.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    canvas.style.width = rect.width + 'px';
    canvas.style.height = rect.height + 'px';
    var ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    return { ctx: ctx, width: rect.width, height: rect.height };
}

function drawPnLChart() {
    var canvas = document.getElementById('pnl-chart');
    var emptyEl = document.getElementById('pnl-chart-empty');
    if (trades.length === 0) {
        canvas.style.display = 'none';
        emptyEl.classList.remove('hidden');
        return;
    }
    canvas.style.display = 'block';
    emptyEl.classList.add('hidden');

    var setup = setupCanvas(canvas);
    var ctx = setup.ctx, width = setup.width, height = setup.height;
    var pad = { top: 20, right: 20, bottom: 30, left: 60 };
    var chartW = width - pad.left - pad.right;
    var chartH = height - pad.top - pad.bottom;

    var sorted = trades.slice().sort(function(a, b) {
        return a.date.localeCompare(b.date) || a.createdAt - b.createdAt;
    });

    var cum = 0;
    var points = [0];
    sorted.forEach(function(t) { cum += t.pnl; points.push(cum); });

    var maxVal = Math.max.apply(null, points.concat([0]));
    var minVal = Math.min.apply(null, points.concat([0]));
    var range = maxVal - minVal || 1;

    ctx.clearRect(0, 0, width, height);

    // Grid lines
    ctx.strokeStyle = 'rgba(42,53,72,0.5)';
    ctx.lineWidth = 1;
    var gridLines = 5;
    for (var i = 0; i <= gridLines; i++) {
        var y = pad.top + (chartH / gridLines) * i;
        ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(width - pad.right, y); ctx.stroke();
        var val = maxVal - (range / gridLines) * i;
        ctx.fillStyle = '#64748b';
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(val.toFixed(0), pad.left - 8, y + 4);
    }

    // Zero line
    if (minVal < 0 && maxVal > 0) {
        var zeroY = pad.top + chartH * (maxVal / range);
        ctx.strokeStyle = 'rgba(148,163,184,0.4)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(pad.left, zeroY); ctx.lineTo(width - pad.right, zeroY); ctx.stroke();
        ctx.setLineDash([]);
    }

    function getX(idx) { return pad.left + (idx / (points.length - 1)) * chartW; }
    function getY(v) { return pad.top + chartH * ((maxVal - v) / range); }

    // Line
    ctx.strokeStyle = cum >= 0 ? '#22c55e' : '#ef4444';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    points.forEach(function(v, idx) {
        var x = getX(idx), yy = getY(v);
        if (idx === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
    });
    ctx.stroke();

    // Gradient fill
    var gradient = ctx.createLinearGradient(0, pad.top, 0, height - pad.bottom);
    if (cum >= 0) {
        gradient.addColorStop(0, 'rgba(34,197,94,0.2)');
        gradient.addColorStop(1, 'rgba(34,197,94,0.01)');
    } else {
        gradient.addColorStop(0, 'rgba(239,68,68,0.01)');
        gradient.addColorStop(1, 'rgba(239,68,68,0.2)');
    }
    ctx.lineTo(getX(points.length - 1), height - pad.bottom);
    ctx.lineTo(pad.left, height - pad.bottom);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();

    // Data points
    points.forEach(function(v, idx) {
        if (idx === 0) return;
        ctx.beginPath();
        ctx.arc(getX(idx), getY(v), 3, 0, Math.PI * 2);
        ctx.fillStyle = v >= 0 ? '#22c55e' : '#ef4444';
        ctx.fill();
    });
}

function drawEmotionChart() {
    var canvas = document.getElementById('emotion-chart');
    var emptyEl = document.getElementById('emotion-chart-empty');
    if (trades.length === 0) {
        canvas.style.display = 'none';
        emptyEl.classList.remove('hidden');
        return;
    }
    canvas.style.display = 'block';
    emptyEl.classList.add('hidden');

    var setup = setupCanvas(canvas);
    var ctx = setup.ctx, width = setup.width, height = setup.height;
    var emotionStats = getEmotionStats();

    var activeEmotions = [];
    for (var key in emotionStats) {
        if (emotionStats[key].total > 0) {
            activeEmotions.push([key, emotionStats[key]]);
        }
    }
    if (activeEmotions.length === 0) {
        canvas.style.display = 'none';
        emptyEl.classList.remove('hidden');
        return;
    }

    var pad = { top: 20, right: 20, bottom: 50, left: 40 };
    var chartW = width - pad.left - pad.right;
    var chartH = height - pad.top - pad.bottom;
    var barCount = activeEmotions.length;
    var barGap = 12;
    var barWidth = Math.min(40, (chartW - barGap * (barCount + 1)) / barCount);
    var totalBarsWidth = barCount * barWidth + (barCount - 1) * barGap;
    var startX = pad.left + (chartW - totalBarsWidth) / 2;

    ctx.clearRect(0, 0, width, height);

    // Grid
    ctx.strokeStyle = 'rgba(42,53,72,0.5)';
    ctx.lineWidth = 1;
    for (var i = 0; i <= 4; i++) {
        var y = pad.top + (chartH / 4) * i;
        ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(width - pad.right, y); ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText((100 - 25 * i) + '%', pad.left - 8, y + 4);
    }

    // Bars
    activeEmotions.forEach(function(item, i) {
        var eKey = item[0], stats = item[1];
        var winRate = stats.total > 0 ? (stats.wins / stats.total * 100) : 0;
        var x = startX + i * (barWidth + barGap);
        var barH = (winRate / 100) * chartH;
        var y = pad.top + chartH - barH;

        var grad = ctx.createLinearGradient(x, y, x, pad.top + chartH);
        if (winRate >= 50) {
            grad.addColorStop(0, 'rgba(34,197,94,0.8)');
            grad.addColorStop(1, 'rgba(34,197,94,0.3)');
        } else {
            grad.addColorStop(0, 'rgba(239,68,68,0.8)');
            grad.addColorStop(1, 'rgba(239,68,68,0.3)');
        }
        ctx.fillStyle = grad;

        var r = Math.min(4, barWidth / 2);
        ctx.beginPath();
        ctx.moveTo(x, pad.top + chartH);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.lineTo(x + barWidth - r, y);
        ctx.quadraticCurveTo(x + barWidth, y, x + barWidth, y + r);
        ctx.lineTo(x + barWidth, pad.top + chartH);
        ctx.closePath();
        ctx.fill();

        // Win rate label
        ctx.fillStyle = '#f1f5f9';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        if (barH > 20) ctx.fillText(winRate.toFixed(0) + '%', x + barWidth / 2, y + 14);

        // Emotion label
        var emotion = EMOTIONS[eKey];
        ctx.fillStyle = '#94a3b8';
        ctx.font = '16px sans-serif';
        ctx.fillText(emotion.emoji, x + barWidth / 2, height - pad.bottom + 20);
        ctx.font = '10px sans-serif';
        ctx.fillText(emotion.label, x + barWidth / 2, height - pad.bottom + 36);
        ctx.font = '9px sans-serif';
        ctx.fillStyle = '#64748b';
        ctx.fillText('(' + stats.total + ')', x + barWidth / 2, height - pad.bottom + 48);
    });
}

// ===== UI RENDERING =====

function renderDashboard() {
    var stats = calculateStats();

    document.getElementById('stat-total').textContent = stats.total;

    var winrateEl = document.getElementById('stat-winrate');
    winrateEl.textContent = stats.total > 0 ? stats.winRate.toFixed(1) + '%' : '0%';
    winrateEl.className = 'stat-value' + (stats.winRate >= 50 ? ' profit' : (stats.winRate > 0 ? ' loss' : ''));

    var pnlEl = document.getElementById('stat-pnl');
    pnlEl.textContent = formatNumber(stats.totalPnl);
    pnlEl.className = 'stat-value' + (stats.totalPnl > 0 ? ' profit' : (stats.totalPnl < 0 ? ' loss' : ''));

    var avgEl = document.getElementById('stat-avg');
    avgEl.textContent = formatNumber(stats.avgPnl);
    avgEl.className = 'stat-value' + (stats.avgPnl > 0 ? ' profit' : (stats.avgPnl < 0 ? ' loss' : ''));

    var ratioEl = document.getElementById('stat-ratio');
    if (stats.profitFactor === Infinity) {
        ratioEl.textContent = '∞'; ratioEl.className = 'stat-value profit';
    } else if (stats.profitFactor === 0) {
        ratioEl.textContent = '--'; ratioEl.className = 'stat-value';
    } else {
        ratioEl.textContent = stats.profitFactor.toFixed(2);
        ratioEl.className = 'stat-value' + (stats.profitFactor >= 1 ? ' profit' : ' loss');
    }

    document.getElementById('stat-maxwin').textContent = formatNumber(stats.maxWin);
    document.getElementById('stat-maxloss').textContent = formatNumber(stats.maxLoss);
    document.getElementById('stat-days').textContent = stats.days;

    drawPnLChart();
    drawEmotionChart();
    renderRecentTrades();
}

function renderRecentTrades() {
    var tbody = document.getElementById('recent-trades-tbody');
    var emptyEl = document.getElementById('recent-empty');
    var sorted = trades.slice().sort(function(a, b) {
        return b.date.localeCompare(a.date) || b.createdAt - a.createdAt;
    });
    var recent = sorted.slice(0, 5);

    if (recent.length === 0) {
        tbody.innerHTML = '';
        emptyEl.classList.remove('hidden');
        return;
    }
    emptyEl.classList.add('hidden');
    tbody.innerHTML = recent.map(function(t) {
        var emotion = EMOTIONS[t.emotion] || { emoji: '❓', label: '未知' };
        return '<tr>' +
            '<td>' + t.date + '</td>' +
            '<td><strong>' + escapeHtml(t.symbol) + '</strong></td>' +
            '<td><span class="direction-tag ' + t.direction + '">' + (t.direction === 'long' ? '做多 ↑' : '做空 ↓') + '</span></td>' +
            '<td>' + t.entryPrice + '</td>' +
            '<td>' + t.exitPrice + '</td>' +
            '<td>' + t.size + '</td>' +
            '<td class="' + (t.pnl >= 0 ? 'pnl-positive' : 'pnl-negative') + '">' + formatNumber(t.pnl) + '</td>' +
            '<td>' + emotion.emoji + ' ' + emotion.label + '</td>' +
            '</tr>';
    }).join('');
}

function renderTrades() {
    var tbody = document.getElementById('trades-tbody');
    var emptyEl = document.getElementById('trades-empty');

    var filtered = trades.slice();
    var dirFilter = document.getElementById('filter-direction').value;
    var emotionFilter = document.getElementById('filter-emotion').value;
    var resultFilter = document.getElementById('filter-result').value;
    var symbolFilter = document.getElementById('filter-symbol').value.trim().toLowerCase();

    if (dirFilter) filtered = filtered.filter(function(t) { return t.direction === dirFilter; });
    if (emotionFilter) filtered = filtered.filter(function(t) { return t.emotion === emotionFilter; });
    if (resultFilter === 'win') filtered = filtered.filter(function(t) { return t.pnl > 0; });
    else if (resultFilter === 'loss') filtered = filtered.filter(function(t) { return t.pnl <= 0; });
    if (symbolFilter) filtered = filtered.filter(function(t) { return t.symbol.toLowerCase().indexOf(symbolFilter) >= 0; });

    filtered.sort(function(a, b) { return b.date.localeCompare(a.date) || b.createdAt - a.createdAt; });

    if (filtered.length === 0) {
        tbody.innerHTML = '';
        emptyEl.classList.remove('hidden');
        return;
    }
    emptyEl.classList.add('hidden');
    tbody.innerHTML = filtered.map(function(t) {
        var emotion = EMOTIONS[t.emotion] || { emoji: '❓', label: '未知' };
        var emotionOptions = '';
        for (var ek in EMOTIONS) {
            emotionOptions += '<option value="' + ek + '"' + (ek === t.emotion ? ' selected' : '') + '>' +
                EMOTIONS[ek].emoji + ' ' + EMOTIONS[ek].label + '</option>';
        }
        return '<tr>' +
            '<td>' + t.date + '</td>' +
            '<td><strong>' + escapeHtml(t.symbol) + '</strong></td>' +
            '<td><span class="direction-tag ' + t.direction + '">' + (t.direction === 'long' ? '做多 ↑' : '做空 ↓') + '</span></td>' +
            '<td>' + t.entryPrice + '</td>' +
            '<td>' + t.exitPrice + '</td>' +
            '<td>' + t.size + '</td>' +
            '<td class="' + (t.pnl >= 0 ? 'pnl-positive' : 'pnl-negative') + '">' + formatNumber(t.pnl) + '</td>' +
            '<td><select class="emotion-inline-select" data-id="' + t.id + '" onchange="updateTradeEmotion(\'' + t.id + '\', this.value)">' + emotionOptions + '</select></td>' +
            '<td class="td-note" title="' + escapeHtml(t.note || '') + '">' + escapeHtml(t.note || '--') + '</td>' +
            '<td><div class="td-actions">' +
                '<button class="btn-icon edit" onclick="editTrade(\'' + t.id + '\')" title="编辑">' +
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>' +
                '</button>' +
                '<button class="btn-icon delete" onclick="confirmDeleteTrade(\'' + t.id + '\')" title="删除">' +
                    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>' +
                '</button>' +
            '</div></td>' +
            '</tr>';
    }).join('');
}

function renderReviews() {
    var listEl = document.getElementById('reviews-list');
    var emptyEl = document.getElementById('reviews-empty');

    var filtered = reviews.slice();
    var search = document.getElementById('review-search').value.trim().toLowerCase();
    var month = document.getElementById('review-month').value;

    if (search) {
        filtered = filtered.filter(function(r) {
            return r.content.toLowerCase().indexOf(search) >= 0 ||
                   (r.lessons && r.lessons.toLowerCase().indexOf(search) >= 0);
        });
    }
    if (month) {
        filtered = filtered.filter(function(r) { return r.date.indexOf(month) === 0; });
    }
    filtered.sort(function(a, b) { return b.date.localeCompare(a.date) || b.createdAt - a.createdAt; });

    if (filtered.length === 0) {
        listEl.innerHTML = '';
        emptyEl.classList.remove('hidden');
        return;
    }
    emptyEl.classList.add('hidden');
    listEl.innerHTML = filtered.map(function(r) {
        var stars = '';
        for (var i = 1; i <= 5; i++) stars += (i <= r.mood ? '★' : '☆');
        var preview = r.content.length > 120 ? r.content.substring(0, 120) + '...' : r.content;
        return '<div class="review-card" data-id="' + r.id + '">' +
            '<div class="review-card-header">' +
                '<span class="review-date">' + r.date + '</span>' +
                '<span class="review-stars">' + stars + '</span>' +
                '<div class="review-card-actions">' +
                    '<button class="btn-icon edit" onclick="editReview(\'' + r.id + '\')" title="编辑">' +
                        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>' +
                    '</button>' +
                    '<button class="btn-icon delete" onclick="confirmDeleteReview(\'' + r.id + '\')" title="删除">' +
                        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>' +
                    '</button>' +
                '</div>' +
            '</div>' +
            '<div class="review-card-body" onclick="viewReview(\'' + r.id + '\')">' +
                '<p class="review-preview">' + escapeHtml(preview) + '</p>' +
                (r.lessons ? '<div class="review-lessons-tag">💡 经验教训</div>' : '') +
                (r.images && r.images.length ? '<div class="review-image-tag">📷 ' + r.images.length + ' 张图片</div>' : '') +
            '</div>' +
        '</div>';
    }).join('');
}

// ===== IDEAS / NOTES =====

function renderIdeas() {
    var listEl = document.getElementById('ideas-list');
    var emptyEl = document.getElementById('ideas-empty');
    var search = (document.getElementById('idea-search').value || '').trim().toLowerCase();

    var filtered = ideas.slice();
    if (search) {
        filtered = filtered.filter(function(it) {
            return it.content.toLowerCase().indexOf(search) >= 0;
        });
    }
    // 排序：置顶优先，未完成优先，再按 createdAt 倒序
    filtered.sort(function(a, b) {
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        if (!!a.done !== !!b.done) return a.done ? 1 : -1;
        return b.createdAt - a.createdAt;
    });

    if (filtered.length === 0) {
        listEl.innerHTML = '';
        emptyEl.classList.remove('hidden');
        return;
    }
    emptyEl.classList.add('hidden');

    var today = todayStr();
    listEl.innerHTML = filtered.map(function(it) {
        var timeStr = new Date(it.createdAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
        var remindHtml = '';
        if (it.remindDate) {
            var overdue = it.remindDate < today && !it.done;
            remindHtml = '<span class="idea-remind-badge' + (overdue ? ' overdue' : '') + '">⏰ ' + it.remindDate + (overdue ? ' · 已过期' : '') + '</span>';
        }
        return '<div class="idea-card' + (it.pinned ? ' pinned' : '') + (it.done ? ' done' : '') + '">' +
            '<div class="idea-card-content">' + escapeHtml(it.content) + '</div>' +
            '<div class="idea-card-meta">' +
                '<span>' + timeStr + '</span>' +
                remindHtml +
                '<div class="idea-card-actions">' +
                    '<button class="btn-icon" onclick="toggleIdeaDone(\'' + it.id + '\')" title="' + (it.done ? '标记未完成' : '标记完成') + '">' +
                        (it.done
                            ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0z"/></svg>'
                            : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>') +
                    '</button>' +
                    '<button class="btn-icon" onclick="toggleIdeaPin(\'' + it.id + '\')" title="' + (it.pinned ? '取消置顶' : '置顶') + '">' +
                        '<svg width="16" height="16" viewBox="0 0 24 24" fill="' + (it.pinned ? '#fbbf24' : 'none') + '" stroke="currentColor" stroke-width="2"><path d="M12 2l2.39 4.84L20 8l-4 3.9.94 5.48L12 14.77 7.06 17.38 8 11.9 4 8l5.61-1.16L12 2z"/></svg>' +
                    '</button>' +
                    '<button class="btn-icon delete" onclick="deleteIdea(\'' + it.id + '\')" title="删除">' +
                        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>' +
                    '</button>' +
                '</div>' +
            '</div>' +
        '</div>';
    }).join('');
}

function checkIdeaReminders() {
    var el = document.getElementById('idea-reminders');
    if (!el) return;
    var today = todayStr();
    var due = ideas.filter(function(it) {
        return !it.done && it.remindDate && it.remindDate <= today;
    });
    if (due.length === 0) {
        el.classList.add('hidden');
        el.innerHTML = '';
        return;
    }
    el.classList.remove('hidden');
    el.innerHTML = '<h4>⏰ 今天需要关注 ' + due.length + ' 条提醒</h4><ul>' +
        due.map(function(it) {
            var preview = it.content.length > 50 ? it.content.substring(0, 50) + '...' : it.content;
            return '<li>' + escapeHtml(preview) + '（' + it.remindDate + '）</li>';
        }).join('') + '</ul>';
}

function addIdea() {
    var input = document.getElementById('idea-input');
    var content = input.value.trim();
    if (!content) return showToast('写点什么再保存吧', 'error');
    var remindDate = document.getElementById('idea-remind-date').value || '';
    var pinned = document.getElementById('idea-pin-check').checked;
    ideas.push({
        id: generateId(),
        content: content,
        remindDate: remindDate,
        pinned: pinned,
        done: false,
        createdAt: Date.now()
    });
    saveIdeas();
    input.value = '';
    document.getElementById('idea-remind-date').value = '';
    document.getElementById('idea-pin-check').checked = false;
    renderIdeas();
    checkIdeaReminders();
    showToast('已记下', 'success');
}

window.toggleIdeaPin = function(id) {
    var it = ideas.find(function(x) { return x.id === id; });
    if (!it) return;
    it.pinned = !it.pinned;
    saveIdeas();
    renderIdeas();
};

window.toggleIdeaDone = function(id) {
    var it = ideas.find(function(x) { return x.id === id; });
    if (!it) return;
    it.done = !it.done;
    saveIdeas();
    renderIdeas();
    checkIdeaReminders();
};

window.deleteIdea = function(id) {
    var it = ideas.find(function(x) { return x.id === id; });
    if (!it) return;
    if (!confirm('删除这条想法？')) return;
    ideas = ideas.filter(function(x) { return x.id !== id; });
    saveIdeas();
    renderIdeas();
    checkIdeaReminders();
};

// ===== VIEW & MODAL MANAGEMENT =====

function switchView(viewName) {
    document.querySelectorAll('.view').forEach(function(v) { v.classList.add('hidden'); });
    document.getElementById('view-' + viewName).classList.remove('hidden');

    document.querySelectorAll('.nav-btn').forEach(function(btn) {
        btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    document.getElementById('mobile-nav').classList.add('hidden');

    // Update FAB visibility based on current view
    var fab = document.getElementById('fab-add');
    if (viewName === 'trades' || viewName === 'reviews') {
        fab.style.display = '';
        fab.onclick = function() {
            if (viewName === 'trades') openTradeModal();
            else openReviewModal();
        };
    }

    if (viewName === 'dashboard') renderDashboard();
    else if (viewName === 'trades') renderTrades();
    else if (viewName === 'reviews') renderReviews();
    else if (viewName === 'ideas') renderIdeas();
}

function openTradeModal(trade) {
    var modal = document.getElementById('trade-modal');
    var title = document.getElementById('modal-title');
    document.getElementById('trade-form').reset();
    document.getElementById('trade-id').value = '';

    if (trade) {
        title.textContent = '编辑交易';
        document.getElementById('trade-id').value = trade.id;
        document.getElementById('trade-date').value = trade.date;
        document.getElementById('trade-symbol').value = trade.symbol;
        document.getElementById('trade-entry').value = trade.entryPrice;
        document.getElementById('trade-exit').value = trade.exitPrice;
        document.getElementById('trade-size').value = trade.size;
        document.getElementById('trade-note').value = trade.note || '';
        selectedDirection = trade.direction;
        selectedEmotion = trade.emotion;
    } else {
        title.textContent = '新增交易';
        document.getElementById('trade-date').value = todayStr();
        selectedDirection = 'long';
        selectedEmotion = '';
    }

    document.querySelectorAll('.dir-btn').forEach(function(btn) {
        btn.classList.toggle('active', btn.dataset.dir === selectedDirection);
    });
    document.querySelectorAll('.emotion-btn').forEach(function(btn) {
        btn.classList.toggle('active', btn.dataset.emotion === selectedEmotion);
    });
    updatePnlPreview();
    modal.classList.remove('hidden');
}

function closeTradeModal() {
    document.getElementById('trade-modal').classList.add('hidden');
}

function openReviewModal(review) {
    var modal = document.getElementById('review-modal');
    var title = document.getElementById('review-modal-title');
    document.getElementById('review-form').reset();
    document.getElementById('review-id').value = '';

    if (review) {
        title.textContent = '编辑复盘';
        document.getElementById('review-id').value = review.id;
        document.getElementById('review-date').value = review.date;
        document.getElementById('review-content').value = review.content;
        document.getElementById('review-lessons').value = review.lessons || '';
        selectedMood = review.mood;
        pendingImages = (review.images || []).slice();
    } else {
        title.textContent = '写复盘';
        document.getElementById('review-date').value = todayStr();
        selectedMood = 3;
        pendingImages = [];
    }
    updateMoodStars();
    renderImagePreviews();
    modal.classList.remove('hidden');
}

function closeReviewModal() {
    document.getElementById('review-modal').classList.add('hidden');
}

function openReviewDetail(review) {
    var modal = document.getElementById('review-detail-modal');
    var stars = '';
    for (var i = 1; i <= 5; i++) stars += (i <= review.mood ? '★' : '☆');

    document.getElementById('review-detail-date').textContent = review.date + ' 复盘';
    var imagesHtml = '';
    if (review.images && review.images.length) {
        imagesHtml = '<div class="detail-section"><span class="detail-label">📷 图片附件</span><div class="detail-images">' +
            review.images.map(function(src, idx) {
                return '<div class="detail-image" onclick="openImageViewer(\'' + review.id + '\',' + idx + ')"><img src="' + src + '" alt="图片"></div>';
            }).join('') + '</div></div>';
    }
    document.getElementById('review-detail-body').innerHTML =
        '<div class="detail-mood"><span class="detail-label">今日心情</span><span class="review-stars">' + stars + '</span></div>' +
        '<div class="detail-section"><span class="detail-label">今日总结</span><div class="detail-content">' + escapeHtml(review.content).replace(/\n/g, '<br>') + '</div></div>' +
        (review.lessons ? '<div class="detail-section"><span class="detail-label">💡 经验教训</span><div class="detail-content">' + escapeHtml(review.lessons).replace(/\n/g, '<br>') + '</div></div>' : '') +
        imagesHtml;

    modal.dataset.reviewId = review.id;
    modal.classList.remove('hidden');
}

function closeReviewDetail() {
    document.getElementById('review-detail-modal').classList.add('hidden');
}

function updatePnlPreview() {
    var entry = parseFloat(document.getElementById('trade-entry').value);
    var exit = parseFloat(document.getElementById('trade-exit').value);
    var size = parseFloat(document.getElementById('trade-size').value);
    var el = document.getElementById('pnl-preview-value');
    if (!isNaN(entry) && !isNaN(exit) && !isNaN(size) && entry > 0 && size > 0) {
        var pnl = calculatePnl(selectedDirection, entry, exit, size);
        el.textContent = formatNumber(pnl);
        el.className = pnl >= 0 ? 'positive' : 'negative';
    } else {
        el.textContent = '--';
        el.className = '';
    }
}

function updateMoodStars() {
    document.querySelectorAll('#mood-stars .star').forEach(function(star) {
        var val = parseInt(star.dataset.value);
        star.classList.toggle('active', val <= selectedMood);
    });
}

// ===== GLOBAL CLICK HANDLERS =====

window.editTrade = function(id) {
    var trade = trades.find(function(t) { return t.id === id; });
    if (trade) openTradeModal(trade);
};

window.updateTradeEmotion = function(id, newEmotion) {
    var trade = trades.find(function(t) { return t.id === id; });
    if (!trade || !EMOTIONS[newEmotion]) return;
    trade.emotion = newEmotion;
    saveTrades();
    renderDashboard();
    showToast('情绪已更新', 'success');
};

window.confirmDeleteTrade = function(id) {
    deleteTargetId = id;
    deleteTargetType = 'trade';
    document.getElementById('delete-modal').classList.remove('hidden');
};

window.editReview = function(id) {
    var review = reviews.find(function(r) { return r.id === id; });
    if (review) openReviewModal(review);
};

window.confirmDeleteReview = function(id) {
    deleteTargetId = id;
    deleteTargetType = 'review';
    document.getElementById('delete-modal').classList.remove('hidden');
};

window.viewReview = function(id) {
    var review = reviews.find(function(r) { return r.id === id; });
    if (review) openReviewDetail(review);
};

window.openImageViewer = function(reviewId, imgIdx) {
    var review = reviews.find(function(r) { return r.id === reviewId; });
    if (!review || !review.images) return;
    document.getElementById('viewer-img').src = review.images[imgIdx];
    document.getElementById('image-viewer').classList.remove('hidden');
};

// ===== ENTER APP =====

function enterApp() {
    document.getElementById('auth-screen').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');
    document.getElementById('user-display').textContent = currentUser;
    var mobileDisplay = document.getElementById('mobile-user-display');
    if (mobileDisplay) mobileDisplay.textContent = currentUser;
    loadTrades();
    loadReviews();
    loadIdeas();
    checkIdeaReminders();
    switchView('dashboard');
}

// ===== INIT & EVENT LISTENERS =====

document.addEventListener('DOMContentLoaded', function() {
    // Auth tabs
    document.querySelectorAll('.auth-tab').forEach(function(tab) {
        tab.addEventListener('click', function() {
            document.querySelectorAll('.auth-tab').forEach(function(t) { t.classList.remove('active'); });
            tab.classList.add('active');
            var isLogin = tab.dataset.tab === 'login';
            document.getElementById('login-form').classList.toggle('hidden', !isLogin);
            document.getElementById('register-form').classList.toggle('hidden', isLogin);
        });
    });

    // Login
    document.getElementById('login-form').addEventListener('submit', async function(e) {
        e.preventDefault();
        var username = document.getElementById('login-username').value.trim();
        var password = document.getElementById('login-password').value;
        if (!username || !password) return showToast('请填写用户名和密码', 'error');
        var ok = await doLogin(username, password);
        if (ok) { showToast('登录成功', 'success'); enterApp(); }
        else { showToast('用户名或密码错误', 'error'); }
    });

    // Register
    document.getElementById('register-form').addEventListener('submit', async function(e) {
        e.preventDefault();
        var username = document.getElementById('reg-username').value.trim();
        var password = document.getElementById('reg-password').value;
        var confirm = document.getElementById('reg-confirm').value;
        if (!username || !password) return showToast('请填写用户名和密码', 'error');
        if (username.length < 2) return showToast('用户名至少2个字符', 'error');
        if (password.length < 6) return showToast('密码至少6位', 'error');
        if (password !== confirm) return showToast('两次密码不一致', 'error');
        var ok = await doRegister(username, password);
        if (ok) { showToast('注册成功', 'success'); enterApp(); }
        else { showToast('用户名已存在', 'error'); }
    });

    // Nav buttons
    document.querySelectorAll('.nav-btn[data-view]').forEach(function(btn) {
        btn.addEventListener('click', function() { switchView(btn.dataset.view); });
    });
    document.querySelectorAll('.btn-link[data-view]').forEach(function(btn) {
        btn.addEventListener('click', function() { switchView(btn.dataset.view); });
    });

    // Logout
    document.getElementById('logout-btn').addEventListener('click', doLogout);
    var mobileLogout = document.getElementById('mobile-logout-btn');
    if (mobileLogout) mobileLogout.addEventListener('click', doLogout);

    // Mobile menu
    document.getElementById('mobile-menu-btn').addEventListener('click', function() {
        document.getElementById('mobile-nav').classList.toggle('hidden');
    });

    // Add trade buttons
    document.getElementById('add-trade-btn').addEventListener('click', function() { openTradeModal(); });
    document.getElementById('fab-add').addEventListener('click', function() { openTradeModal(); });

    // Add review button
    var addReviewBtn = document.getElementById('add-review-btn');
    if (addReviewBtn) addReviewBtn.addEventListener('click', function() { openReviewModal(); });

    // Trade modal close
    document.getElementById('modal-close-btn').addEventListener('click', closeTradeModal);
    document.querySelectorAll('.modal-cancel').forEach(function(btn) { btn.addEventListener('click', closeTradeModal); });
    document.querySelector('#trade-modal .modal-overlay').addEventListener('click', closeTradeModal);

    // Review modal close
    document.querySelectorAll('.review-modal-close, .review-modal-cancel').forEach(function(btn) { btn.addEventListener('click', closeReviewModal); });
    var reviewOverlay = document.querySelector('#review-modal .modal-overlay');
    if (reviewOverlay) reviewOverlay.addEventListener('click', closeReviewModal);

    // Review detail modal close
    document.querySelectorAll('.review-detail-close').forEach(function(btn) { btn.addEventListener('click', closeReviewDetail); });
    var detailOverlay = document.querySelector('#review-detail-modal .modal-overlay');
    if (detailOverlay) detailOverlay.addEventListener('click', closeReviewDetail);

    // Review detail edit/delete
    var detailEditBtn = document.getElementById('review-detail-edit');
    if (detailEditBtn) {
        detailEditBtn.addEventListener('click', function() {
            var id = document.getElementById('review-detail-modal').dataset.reviewId;
            var review = reviews.find(function(r) { return r.id === id; });
            closeReviewDetail();
            if (review) openReviewModal(review);
        });
    }
    var detailDeleteBtn = document.getElementById('review-detail-delete');
    if (detailDeleteBtn) {
        detailDeleteBtn.addEventListener('click', function() {
            var id = document.getElementById('review-detail-modal').dataset.reviewId;
            closeReviewDetail();
            deleteTargetId = id;
            deleteTargetType = 'review';
            document.getElementById('delete-modal').classList.remove('hidden');
        });
    }

    // Delete confirm
    document.getElementById('confirm-delete-btn').addEventListener('click', function() {
        if (deleteTargetType === 'trade') {
            trades = trades.filter(function(t) { return t.id !== deleteTargetId; });
            saveTrades();
            renderTrades();
            renderDashboard();
            showToast('交易记录已删除', 'success');
        } else if (deleteTargetType === 'review') {
            reviews = reviews.filter(function(r) { return r.id !== deleteTargetId; });
            saveReviews();
            renderReviews();
            showToast('复盘记录已删除', 'success');
        }
        deleteTargetId = null;
        deleteTargetType = null;
        document.getElementById('delete-modal').classList.add('hidden');
    });
    document.querySelectorAll('.delete-cancel').forEach(function(btn) {
        btn.addEventListener('click', function() { document.getElementById('delete-modal').classList.add('hidden'); });
    });
    document.querySelector('#delete-modal .modal-overlay').addEventListener('click', function() {
        document.getElementById('delete-modal').classList.add('hidden');
    });

    // Direction toggle
    document.querySelectorAll('.dir-btn').forEach(function(btn) {
        btn.addEventListener('click', function() {
            selectedDirection = btn.dataset.dir;
            document.querySelectorAll('.dir-btn').forEach(function(b) { b.classList.remove('active'); });
            btn.classList.add('active');
            updatePnlPreview();
        });
    });

    // Emotion buttons
    document.querySelectorAll('.emotion-btn').forEach(function(btn) {
        btn.addEventListener('click', function() {
            selectedEmotion = btn.dataset.emotion;
            document.querySelectorAll('.emotion-btn').forEach(function(b) { b.classList.remove('active'); });
            btn.classList.add('active');
        });
    });

    // Mood stars
    document.querySelectorAll('#mood-stars .star').forEach(function(star) {
        star.addEventListener('click', function() {
            selectedMood = parseInt(star.dataset.value);
            updateMoodStars();
        });
    });

    // PnL preview live update
    ['trade-entry', 'trade-exit', 'trade-size'].forEach(function(id) {
        document.getElementById(id).addEventListener('input', updatePnlPreview);
    });

    // Trade form submit
    document.getElementById('trade-form').addEventListener('submit', function(e) {
        e.preventDefault();
        if (!selectedEmotion) return showToast('请选择交易情绪', 'error');

        var id = document.getElementById('trade-id').value;
        var date = document.getElementById('trade-date').value;
        var symbol = document.getElementById('trade-symbol').value.trim();
        var entryPrice = parseFloat(document.getElementById('trade-entry').value);
        var exitPrice = parseFloat(document.getElementById('trade-exit').value);
        var size = parseFloat(document.getElementById('trade-size').value);
        var note = document.getElementById('trade-note').value.trim();
        var pnl = calculatePnl(selectedDirection, entryPrice, exitPrice, size);

        if (id) {
            var trade = trades.find(function(t) { return t.id === id; });
            if (trade) {
                trade.date = date; trade.symbol = symbol; trade.direction = selectedDirection;
                trade.entryPrice = entryPrice; trade.exitPrice = exitPrice; trade.size = size;
                trade.pnl = pnl; trade.emotion = selectedEmotion; trade.note = note;
            }
            showToast('交易记录已更新', 'success');
        } else {
            trades.push({
                id: generateId(), date: date, symbol: symbol, direction: selectedDirection,
                entryPrice: entryPrice, exitPrice: exitPrice, size: size, pnl: pnl,
                emotion: selectedEmotion, note: note, createdAt: Date.now()
            });
            showToast('交易记录已保存', 'success');
        }
        saveTrades();
        closeTradeModal();
        renderTrades();
        renderDashboard();
    });

    // Review form submit
    document.getElementById('review-form').addEventListener('submit', function(e) {
        e.preventDefault();
        if (selectedMood === 0) return showToast('请选择今日心情', 'error');
        var id = document.getElementById('review-id').value;
        var date = document.getElementById('review-date').value;
        var content = document.getElementById('review-content').value.trim();
        var lessons = document.getElementById('review-lessons').value.trim();
        if (!content) return showToast('请填写复盘内容', 'error');

        if (id) {
            var review = reviews.find(function(r) { return r.id === id; });
            if (review) {
                review.date = date; review.content = content;
                review.lessons = lessons; review.mood = selectedMood;
                review.images = pendingImages.slice();
            }
            showToast('复盘已更新', 'success');
        } else {
            reviews.push({
                id: generateId(), date: date, content: content,
                lessons: lessons, mood: selectedMood,
                images: pendingImages.slice(),
                createdAt: Date.now()
            });
            showToast('复盘已保存', 'success');
        }
        saveReviews();
        closeReviewModal();
        renderReviews();
    });

    // Trade filters
    ['filter-direction', 'filter-emotion', 'filter-result', 'filter-symbol'].forEach(function(id) {
        document.getElementById(id).addEventListener('input', renderTrades);
    });

    // Review filters
    document.getElementById('review-search').addEventListener('input', renderReviews);
    document.getElementById('review-month').addEventListener('input', renderReviews);

    // Ideas
    document.getElementById('idea-add-btn').addEventListener('click', addIdea);
    document.getElementById('idea-input').addEventListener('keydown', function(e) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); addIdea(); }
    });
    document.getElementById('idea-search').addEventListener('input', renderIdeas);

    // Import trades
    document.getElementById('import-trades-btn').addEventListener('click', openImportModal);
    document.querySelectorAll('.import-cancel').forEach(function(btn) {
        btn.addEventListener('click', closeImportModal);
    });
    document.querySelector('#import-modal .modal-overlay').addEventListener('click', closeImportModal);

    document.getElementById('import-parse-btn').addEventListener('click', function() {
        var text = document.getElementById('import-textarea').value;
        if (!text.trim()) return showToast('请先粘贴数据', 'error');
        var defaultSymbolEl = document.getElementById('import-default-symbol');
        var defaultSymbol = defaultSymbolEl ? defaultSymbolEl.value.trim() : '';
        parsedImportResults = parseImportText(text, defaultSymbol);
        renderImportPreview(parsedImportResults);
    });

    document.getElementById('import-confirm-btn').addEventListener('click', function() {
        var validOnes = parsedImportResults.filter(function(r) { return r.valid; });
        if (validOnes.length === 0) return showToast('没有可导入的数据', 'error');
        validOnes.forEach(function(r) {
            trades.push({
                id: generateId(),
                date: r.data.date,
                symbol: r.data.symbol,
                direction: r.data.direction,
                entryPrice: r.data.entryPrice,
                exitPrice: r.data.exitPrice,
                size: r.data.size,
                pnl: r.data.pnl,
                emotion: r.data.emotion,
                note: r.data.note,
                createdAt: Date.now() + Math.floor(Math.random() * 1000)
            });
        });
        saveTrades();
        closeImportModal();
        renderTrades();
        renderDashboard();
        showToast('成功导入 ' + validOnes.length + ' 条交易', 'success');
    });

    // Image upload
    var imgBtn = document.getElementById('image-upload-btn');
    var imgInput = document.getElementById('review-images-input');
    if (imgBtn && imgInput) {
        imgBtn.addEventListener('click', function() { imgInput.click(); });
        imgInput.addEventListener('change', async function(e) {
            var files = Array.from(e.target.files);
            for (var i = 0; i < files.length; i++) {
                try {
                    var dataUrl = await compressImage(files[i]);
                    pendingImages.push(dataUrl);
                } catch (err) {
                    showToast('图片处理失败', 'error');
                }
            }
            renderImagePreviews();
            imgInput.value = '';
            try {
                var test = JSON.stringify(reviews) + JSON.stringify(pendingImages);
                if (test.length > 4500000) showToast('图片较多，接近存储上限', 'error');
            } catch(e) {}
        });
    }

    // Image viewer close
    var viewer = document.getElementById('image-viewer');
    var viewerClose = document.getElementById('viewer-close');
    if (viewer) {
        viewer.addEventListener('click', function(e) {
            if (e.target === viewer || e.target === viewerClose) {
                viewer.classList.add('hidden');
            }
        });
    }

    // Window resize - redraw charts
    var resizeTimer;
    window.addEventListener('resize', function() {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function() {
            if (!document.getElementById('view-dashboard').classList.contains('hidden')) {
                drawPnLChart();
                drawEmotionChart();
            }
        }, 250);
    });

    // Escape to close modals
    document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape') {
            closeTradeModal();
            closeReviewModal();
            closeReviewDetail();
            document.getElementById('delete-modal').classList.add('hidden');
            document.getElementById('image-viewer').classList.add('hidden');
        }
    });

    // Auto login check
    if (checkAuth()) { enterApp(); }
});
