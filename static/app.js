'use strict';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const state = { user: null, stats: null, offset: 0, limit: 10, recurring: false };
const colors = ['#315c43', '#9cbd77', '#d2dfaa', '#d5b68f', '#91afa5', '#b6a2c3'];
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const formObject = form => Object.fromEntries(new FormData(form).entries());
const currency = () => (state.user?.currency || 'USD').toUpperCase();
function money(value, code = currency()) {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: code }).format(Number(value) || 0); }
  catch { return `${code} ${(Number(value) || 0).toFixed(2)}`; }
}
function notify(message, error = false) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.className = `toast visible${error ? ' error' : ''}`;
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => { toast.className = 'toast'; }, 4500);
}
async function api(path, options = {}) {
  const config = { credentials: 'same-origin', ...options, headers: { ...options.headers } };
  if (config.body && !(config.body instanceof FormData)) {
    config.headers['Content-Type'] = 'application/json';
    config.body = JSON.stringify(config.body);
  }
  const response = await fetch(path, config);
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) {
    const error = new Error(typeof data === 'object' && data ? (data.error || data.message || `Request failed (${response.status})`) : (data || `Request failed (${response.status})`));
    error.status = response.status;
    throw error;
  }
  return data;
}
function handleError(error) {
  if (error.status === 401) showAuth();
  notify(error.message || 'Something went wrong. Please try again.', true);
}
function showAuth() { state.user = null; $('#app').hidden = true; $('#auth').hidden = false; }
function showApp(user) {
  state.user = user;
  $('#auth').hidden = true;
  $('#app').hidden = false;
  const name = user.name || user.userid || 'there';
  $('#greeting').innerHTML = `Hello, ${escapeHTML(name.split(' ')[0])} <span>✳</span>`;
  $('#avatar').textContent = name.charAt(0).toUpperCase();
  const form = $('#profile-form');
  ['name', 'email', 'address', 'country', 'currency'].forEach(key => { form.elements[key].value = user[key] || (key === 'currency' ? 'USD' : ''); });
  $$('#email-export-form input, #email-summary-form input').forEach(input => { input.value = user.email || ''; });
  navigate();
  refresh();
}
function navigate() {
  const page = location.hash.slice(1);
  const current = ['home', 'transactions', 'accounts', 'scheduled', 'settings'].includes(page) ? page : 'home';
  $$('.page').forEach(section => { section.hidden = section.id !== `page-${current}`; });
  $$('.nav a').forEach(link => { link.classList.toggle('active', link.dataset.page === current); });
  $('.topbar-title').innerHTML = `${{ home: 'The overview', transactions: 'Transactions', accounts: 'Accounts', scheduled: 'Scheduled', settings: 'Settings' }[current]} <span>✳</span>`;
  if (current === 'home' && state.stats) requestAnimationFrame(drawCharts);
  if (current === 'transactions' && state.user) loadTransactions();
  if (current === 'scheduled' && state.user) loadRecurring();
}
function empty(message) { return `<div class="empty">${escapeHTML(message)}</div>`; }
function transactionRows(items, recurring = false) {
  if (!items.length) return empty(recurring ? 'No scheduled transactions yet.' : 'No transactions yet. Add one to get started.');
  return items.map(item => {
    const income = String(item.type).toLowerCase() === 'income';
    const date = item.date || '';
    const detail = recurring ? [item.repeat, item.end_date ? `until ${item.end_date}` : ''].filter(Boolean).join(' · ') : [item.category, item.account].filter(Boolean).join(' · ');
    return `<div class="transaction-row"><div class="transaction-icon">${income ? '↙' : '↗'}</div><div class="transaction-info"><strong>${escapeHTML(item.description || item.category || 'Transaction')}</strong><small>${escapeHTML(detail)}</small></div><div class="transaction-amount ${income ? 'income' : ''}">${income ? '+' : '−'}${escapeHTML(money(item.amount, item.currency || currency()))}<small>${escapeHTML(date)}</small></div></div>`;
  }).join('');
}
async function loadTransactions() {
  try {
    const items = await api(`/api/transactions?limit=${state.limit + 1}&offset=${state.offset}`);
    if (!Array.isArray(items)) throw new Error('Unexpected transactions response.');
    $('#transaction-list').innerHTML = transactionRows(items.slice(0, state.limit));
    $('#previous').disabled = state.offset === 0;
    $('#next').disabled = items.length <= state.limit;
    $('#page-number').textContent = `Page ${Math.floor(state.offset / state.limit) + 1}`;
  } catch (error) { handleError(error); }
}
async function loadRecent() {
  try {
    const items = await api('/api/transactions?limit=5&offset=0');
    if (!Array.isArray(items)) throw new Error('Unexpected transactions response.');
    $('#recent-list').innerHTML = transactionRows(items);
  } catch (error) { handleError(error); }
}
async function loadRecurring() {
  try {
    const items = await api('/api/recurring');
    if (!Array.isArray(items)) throw new Error('Unexpected scheduled transactions response.');
    $('#recurring-list').innerHTML = transactionRows(items, true);
  } catch (error) { handleError(error); }
}
async function loadStats() {
  try {
    state.stats = await api('/api/stats');
    if (!state.stats || typeof state.stats !== 'object') throw new Error('Unexpected statistics response.');
    renderStats();
  } catch (error) { handleError(error); }
}
function refresh() { loadStats(); loadRecent(); if (!$('#page-transactions').hidden) loadTransactions(); if (!$('#page-scheduled').hidden) loadRecurring(); }
function renderStats() {
  const stats = state.stats;
  $('#stats-cards').innerHTML = [['balance', 'Total balance', '◈', 'Your financial big picture'], ['income', 'Total income', '↙', 'Money coming in'], ['expenses', 'Total expenses', '↗', 'Money going out']].map(([key, title, icon, note]) => `<article class="card stat ${key}"><div class="stat-top"><span>${title}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${escapeHTML(money(stats[key]))}</div><div class="stat-note">${note}</div></article>`).join('');
  const accounts = stats.accounts || [];
  $('#account-list').innerHTML = accounts.length ? accounts.map(account => `<article class="card account-card"><div class="stat-top"><span>${escapeHTML(account.account)}</span><span class="stat-icon">▤</span></div><div class="stat-value">${escapeHTML(money(account.balance))}</div><div class="account-meta"><span>Income<strong>${escapeHTML(money(account.income))}</strong></span><span>Expenses<strong>${escapeHTML(money(account.expenses))}</strong></span></div></article>`).join('') : `<div class="card">${empty('Your accounts will appear here when you add transactions.')}</div>`;
  const periods = stats.periods || {};
  $('#period-list').innerHTML = [['month', 'This month'], ['ytd', 'Year to date'], ['monthly_average', 'Monthly average'], ['yearly_average', 'Yearly average']].map(([key, label]) => `<div class="period"><h3>${label}</h3>${['income', 'expenses', 'balance'].map(field => `<p><span>${field[0].toUpperCase() + field.slice(1)}</span><strong>${escapeHTML(money(periods[key]?.[field]))}</strong></p>`).join('')}</div>`).join('');
  const categories = (stats.categories || []).filter(item => String(item.type).toLowerCase() === 'expense' && Number(item.total) > 0);
  $('#donut-total').textContent = money(categories.reduce((sum, item) => sum + Number(item.total), 0));
  $('#category-legend').innerHTML = categories.length ? categories.map((item, index) => `<div class="category-row"><i style="background:${colors[index % colors.length]}"></i>${escapeHTML(item.category)}<strong>${escapeHTML(money(item.total))}</strong></div>`).join('') : empty('No expenses to display yet.');
  if (!$('#page-home').hidden) requestAnimationFrame(drawCharts);
}
function prepareCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * ratio); canvas.height = Math.round(rect.height * ratio);
  const ctx = canvas.getContext('2d'); ctx.scale(ratio, ratio);
  return { ctx, width: rect.width, height: rect.height };
}
function drawCharts() {
  if (!state.stats) return;
  const monthly = state.stats.monthly || [];
  const flow = prepareCanvas($('#flow-chart'));
  $('#flow-empty').hidden = monthly.length > 0;
  if (flow && monthly.length) {
    const { ctx, width, height } = flow; const data = monthly.slice(-12); const max = Math.max(1, ...data.flatMap(item => [Number(item.income) || 0, Number(item.expenses) || 0]));
    const left = 42, bottom = 25, top = 12, plot = height - bottom - top, step = (width - left - 5) / data.length;
    ctx.font = '10px sans-serif'; ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) { const y = top + plot * i / 4; ctx.strokeStyle = '#e8ede7'; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(width, y); ctx.stroke(); ctx.fillStyle = '#99a59a'; ctx.fillText(new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(max * (4 - i) / 4), left - 7, y + 3); }
    data.forEach((item, i) => { const x = left + step * i + step / 2; const bar = Math.min(18, step * .27); [item.income, item.expenses].forEach((value, j) => { const h = Math.max(0, Number(value) || 0) / max * plot; ctx.fillStyle = j ? '#c9dc9d' : '#315c43'; ctx.fillRect(x + (j ? 2 : -bar - 2), top + plot - h, bar, h); }); ctx.fillStyle = '#99a59a'; ctx.textAlign = 'center'; ctx.fillText(String(item.month || '').slice(0, 7), x, height - 5, Math.max(step - 2, 1)); });
  }
  const donut = prepareCanvas($('#category-chart'));
  if (donut) {
    const { ctx, width, height } = donut; const categories = (state.stats.categories || []).filter(item => String(item.type).toLowerCase() === 'expense' && Number(item.total) > 0); const total = categories.reduce((sum, item) => sum + Number(item.total), 0); let angle = -Math.PI / 2;
    ctx.lineWidth = 22; ctx.strokeStyle = '#edf1e9'; ctx.beginPath(); ctx.arc(width / 2, height / 2, Math.min(width, height) / 2 - 13, 0, Math.PI * 2); ctx.stroke();
    categories.forEach((item, i) => { const end = angle + Number(item.total) / total * Math.PI * 2; ctx.strokeStyle = colors[i % colors.length]; ctx.beginPath(); ctx.arc(width / 2, height / 2, Math.min(width, height) / 2 - 13, angle, end); ctx.stroke(); angle = end; });
  }
}
function summaryImage() {
  if (!state.stats) throw new Error('Statistics are not available yet.');
  const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 630; const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f6f7f3'; ctx.fillRect(0, 0, 1200, 630); ctx.fillStyle = '#264d3a'; ctx.fillRect(0, 0, 1200, 140);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 42px sans-serif'; ctx.fillText('✳  ledgerly.', 70, 88); ctx.fillStyle = '#879088'; ctx.font = '20px sans-serif'; ctx.fillText('YOUR FINANCIAL SNAPSHOT', 70, 215);
  ctx.fillStyle = '#202b24'; ctx.font = 'bold 42px sans-serif'; ctx.fillText('A little more clarity.', 70, 280);
  [['BALANCE', state.stats.balance], ['INCOME', state.stats.income], ['EXPENSES', state.stats.expenses]].forEach(([label, value], i) => { const x = 70 + i * 365; ctx.fillStyle = '#fff'; ctx.fillRect(x, 330, 330, 155); ctx.fillStyle = '#879088'; ctx.font = 'bold 16px sans-serif'; ctx.fillText(label, x + 24, 375); ctx.fillStyle = '#264d3a'; ctx.font = 'bold 31px sans-serif'; ctx.fillText(money(value), x + 24, 435, 280); });
  ctx.fillStyle = '#879088'; ctx.font = '18px sans-serif'; ctx.fillText(`Your money, in focus  •  ${new Date().toLocaleDateString()}`, 70, 560);
  return canvas.toDataURL('image/png');
}
function setTheme(value) {
  const dark = value === 'dark' || (value === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('#theme').value = value;
}

$$('[data-auth]').forEach(button => button.addEventListener('click', () => {
  const register = button.dataset.auth === 'register';
  $$('#auth .auth-tabs button').forEach(tab => tab.classList.toggle('active', tab === button));
  $('#login-form').hidden = register; $('#register-form').hidden = !register;
  $('#auth-title').textContent = register ? 'Let’s get started.' : 'Good to see you again.';
  $('#auth-subtitle').textContent = register ? 'A clearer picture starts here.' : 'Pick up right where you left off.';
}));
['login', 'register'].forEach(action => $(`#${action}-form`).addEventListener('submit', async event => {
  event.preventDefault(); const button = event.currentTarget.querySelector('[type=submit]'); button.disabled = true;
  try { await api(`/api/auth/${action}`, { method: 'POST', body: formObject(event.currentTarget) }); showApp(await api('/api/me')); }
  catch (error) { handleError(error); } finally { button.disabled = false; }
}));
$('#logout').addEventListener('click', async () => { try { await api('/api/auth/logout', { method: 'POST' }); state.stats = null; state.offset = 0; showAuth(); } catch (error) { handleError(error); } });
window.addEventListener('hashchange', navigate);
window.addEventListener('resize', () => { if (!$('#page-home').hidden) drawCharts(); });
$('#previous').addEventListener('click', () => { state.offset = Math.max(0, state.offset - state.limit); loadTransactions(); });
$('#next').addEventListener('click', () => { state.offset += state.limit; loadTransactions(); });
function openTransaction(recurring) {
  state.recurring = recurring; const form = $('#transaction-form'); form.reset();
  const now = new Date(); form.elements.date.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  form.elements.currency.value = currency(); $('#recurring-fields').hidden = !recurring;
  $('#dialog-title').textContent = recurring ? 'Add schedule' : 'Add transaction';
  $('#dialog-description').textContent = recurring ? 'Make room for the things that repeat.' : 'Every entry brings the picture into focus.';
  $('#transaction-dialog').showModal();
}
$$('[data-open-transaction]').forEach(button => button.addEventListener('click', () => openTransaction(false)));
$('#open-recurring').addEventListener('click', () => openTransaction(true));
$$('#transaction-dialog .close').forEach(button => button.addEventListener('click', () => $('#transaction-dialog').close()));
$('#transaction-form').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.currentTarget; const body = formObject(form); body.amount = Number(body.amount); body.currency = body.currency.toUpperCase();
  if (!state.recurring) { delete body.repeat; delete body.end_date; } else if (!body.end_date) { delete body.end_date; }
  if (body.end_date && body.end_date < body.date) { notify('End date must be on or after the start date.', true); return; }
  const button = form.querySelector('[type=submit]'); button.disabled = true;
  try { await api(state.recurring ? '/api/recurring' : '/api/transactions', { method: 'POST', body }); $('#transaction-dialog').close(); notify(state.recurring ? 'Schedule added.' : 'Transaction added.'); refresh(); }
  catch (error) { handleError(error); } finally { button.disabled = false; }
});
$('#profile-form').addEventListener('submit', async event => {
  event.preventDefault(); const body = formObject(event.currentTarget); body.currency = body.currency.toUpperCase();
  try { await api('/api/me', { method: 'PUT', body }); state.user = await api('/api/me'); showApp(state.user); notify('Settings saved.'); } catch (error) { handleError(error); }
});
$('#theme').addEventListener('change', event => { localStorage.setItem('ledgerly-theme', event.target.value); setTheme(event.target.value); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if ($('#theme').value === 'system') setTheme('system'); });
$('#import-file').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return; const body = new FormData(); body.append('file', file);
  try { await api('/api/import', { method: 'POST', body }); state.offset = 0; notify('CSV imported.'); refresh(); } catch (error) { handleError(error); } finally { event.target.value = ''; }
});
$('#download-summary').addEventListener('click', () => { try { const link = document.createElement('a'); link.href = summaryImage(); link.download = 'ledgerly-summary.png'; link.click(); } catch (error) { handleError(error); } });
[['email-export-form', '/api/email-export'], ['email-summary-form', '/api/email-summary']].forEach(([id, path]) => $(`#${id}`).addEventListener('submit', async event => {
  event.preventDefault(); const body = formObject(event.currentTarget); const button = event.currentTarget.querySelector('button'); button.disabled = true;
  try { if (id === 'email-summary-form') body.image = summaryImage(); await api(path, { method: 'POST', body }); notify('Email sent.'); } catch (error) { handleError(error); } finally { button.disabled = false; }
}));
$('#today').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
setTheme(localStorage.getItem('ledgerly-theme') || 'light');
api('/api/me').then(showApp).catch(error => { showAuth(); if (error.status !== 401) notify(error.message || 'Unable to connect to the server.', true); });