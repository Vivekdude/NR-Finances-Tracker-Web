'use strict';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const state = { user: null, stats: null, offset: 0, limit: 25, recurring: false, recurringItems: [], editingItem: null, recentItems: [], transactionItems: [], loading: false, reloadTransactions: false, more: true };
const report = { period: 'year', anchor: new Date(), data: null, request: 0 };
const breakdowns = { year: { anchor: new Date(), request: 0 }, month: { anchor: new Date(), request: 0 } };
const colors = ['#315c43', '#9cbd77', '#d2dfaa', '#d5b68f', '#91afa5', '#b6a2c3'];
const currencies = ['EUR', 'USD', 'INR', 'JPY', 'CNY', 'MYR', 'GBP', 'SGD', 'AED'];
const categories = ['Food', 'Groceries', 'Apparel', 'Household', 'Pets', 'Social Life', 'Transport', 'Culture', 'Beauty', 'Health', 'Education', 'Gift', 'Miscelaneous', 'Bad Debt', 'Taxes', 'Salary', 'Business', 'Investments', 'Other'];
const accounts = ['Cash', 'Credit Card', 'Bank Account', 'Gift Coupon'];
const categoryIcons = ['🍽', '🛒', '👕', '🏠', '🐾', '☕', '🚉', '🎭', '✿', '✚', '📚', '🎁', '⋯', '⚠', '§', '💼', '▣', '↗', '•'];
const accountIcons = ['💵', '💳', '🏦', '🎟'];
function setupControls() {
  $$('input[name="currency"]').forEach(input => {
    const select = document.createElement('select'); select.name = 'currency'; select.required = true;
    currencies.forEach(code => select.add(new Option(code, code)));
    select.value = 'USD'; input.replaceWith(select);
  });
  const register = $('#register-form');
  ['address', 'country'].forEach(name => { register.elements[name].required = true; });
  const phone = document.createElement('label'); phone.textContent = 'Phone';
  const phoneInput = document.createElement('input'); phoneInput.name = 'phone'; phoneInput.type = 'tel'; phoneInput.autocomplete = 'tel'; phoneInput.required = true; phone.append(phoneInput);
  register.querySelector('.form-grid').append(phone);
  register.elements.password.minLength = 8;
  const profile = $('#profile-form');
  ['name', 'email', 'address', 'country'].forEach(name => { profile.elements[name].readOnly = true; });
  const profileNote = document.createElement('p'); profileNote.className = 'muted'; profileNote.textContent = 'Only currency can be changed here; profile details are read-only.'; profile.prepend(profileNote);
  [['category', categories, categoryIcons], ['account', accounts, accountIcons]].forEach(([name, values, icons]) => {
    const input = $(`#transaction-form [name="${name}"]`);
    const fieldset = document.createElement('fieldset'); fieldset.className = 'choice-field span-2';
    const legend = document.createElement('legend'); legend.textContent = name[0].toUpperCase() + name.slice(1); fieldset.append(legend);
    const grid = document.createElement('div'); grid.className = 'choice-grid';
    values.forEach((value, index) => {
      const label = document.createElement('label'); label.className = 'choice';
      const radio = document.createElement('input'); radio.type = 'radio'; radio.name = name; radio.value = value; radio.required = true;
      const text = document.createElement('span'); text.textContent = `${icons[index]} ${value}`;
      label.append(radio, text); grid.append(label);
    });
    fieldset.append(grid); input.parentElement.replaceWith(fieldset);
  });
  const repeat = $('#transaction-form [name="repeat"]'); repeat.replaceChildren();
  ['Day', 'Week', 'Month', 'Quarter', '6 months', 'Year'].forEach(value => repeat.add(new Option(value, value)));
  repeat.value = 'Month';
  const end = $('#transaction-form [name="end_date"]'); end.required = false;
  const theme = $('#theme'); theme.replaceChildren();
  ['Light', 'Dark', 'Vivid', 'Pride'].forEach(value => theme.add(new Option(value, value)));
  const nav = document.createElement('a'); nav.href = '#statistics'; nav.dataset.page = 'statistics'; nav.innerHTML = '<span>▥</span> Statistics';
  $('[data-page="accounts"]').before(nav);
  const section = document.createElement('section'); section.id = 'page-statistics'; section.className = 'page'; section.hidden = true;
  section.innerHTML = '<div class="page-heading"><div><div class="eyebrow">YOUR MONEY IN PERSPECTIVE</div><h1>Statistics <span>✳</span></h1><p>Totals and charts include foreign transactions converted to your preferred currency.</p></div></div><div id="statistics-charts"></div>';
  section.querySelector('.page-heading').insertAdjacentHTML('beforeend', '<div class="report-navigation"><label>Report period <select id="report-period"><option value="month">Month</option><option value="quarter">Quarter</option><option value="half-year">6 months</option><option value="year" selected>Year</option></select></label><div class="report-arrows"><button type="button" class="button secondary" id="report-previous" aria-label="Previous period">‹</button><strong id="report-label" aria-live="polite"></strong><button type="button" class="button secondary" id="report-next" aria-label="Next period">›</button></div></div>');
  $('#page-accounts').before(section);
  const charts = $('.dashboard-grid').cloneNode(true);
  charts.querySelectorAll('[id]').forEach(element => { element.id = `stats-${element.id}`; });
  $('.dashboard-grid .breakdown-card h2').textContent = 'Spending Breakdown - YTD';
  charts.querySelector('.breakdown-card h2').textContent = 'Spending breakdown';
  ['year', 'month'].forEach(period => {
    const card = $('.dashboard-grid .breakdown-card').cloneNode(true);
    card.querySelector('h2').textContent = `Spending Breakdown - ${period === 'year' ? 'Annual' : 'Monthly'}`;
    card.querySelector('p').textContent = 'Expenses by category';
    card.querySelector('.card-icon').outerHTML = `<div class="report-arrows"><button type="button" class="button secondary" data-breakdown="${period}" data-direction="-1" aria-label="Previous ${period}" disabled>‹</button><strong id="breakdown-${period}-label" aria-live="polite"></strong><button type="button" class="button secondary" data-breakdown="${period}" data-direction="1" aria-label="Next ${period}" disabled>›</button></div>`;
    card.querySelector('canvas').id = `breakdown-${period}-chart`;
    card.querySelector('[id="donut-total"]').id = `breakdown-${period}-total`;
    card.querySelector('[id="category-legend"]').id = `breakdown-${period}-legend`;
    card.insertAdjacentHTML('beforeend', `<div id="breakdown-${period}-summary" class="breakdown-summary"></div>`);
    $('.dashboard-grid').append(card);
  });
  const totals = document.createElement('div'); totals.id = 'statistics-totals'; totals.className = 'stats-grid';
  const line = document.createElement('article'); line.className = 'card chart-card';
  line.innerHTML = '<div class="card-heading"><div><h2>Monthly trends</h2><p>Income and expenses over the year</p></div><div class="legend"><span><i class="income-dot"></i> Income</span><span><i class="expense-dot"></i> Expenses</span></div></div><div class="chart-wrap"><canvas id="stats-line-chart" aria-label="Monthly income and expenses line chart" role="img"></canvas></div>';
  line.querySelector('p').textContent = 'Income and expenses in the selected period';
  const incomeChart = charts.querySelector('.breakdown-card').cloneNode(true);
  incomeChart.querySelector('h2').textContent = 'Income breakdown';
  incomeChart.querySelector('p').textContent = 'Your income by category';
  incomeChart.querySelector('canvas').id = 'stats-income-chart';
  incomeChart.querySelector('canvas').setAttribute('aria-label', 'Income categories chart');
  incomeChart.querySelector('#stats-donut-total').id = 'stats-income-total';
  incomeChart.querySelector('small').textContent = 'TOTAL INCOME';
  incomeChart.querySelector('#stats-category-legend').id = 'stats-income-legend';
  charts.append(incomeChart, line);
  const foreign = document.createElement('article'); foreign.className = 'card foreign-expenses'; foreign.id = 'foreign-expenses';
  $('#statistics-charts').append(totals, foreign, charts, $('.periods-card'));
  const gear = document.createElement('a'); gear.href = '#settings'; gear.className = 'header-settings'; gear.setAttribute('aria-label', 'Settings'); gear.textContent = '⚙';
  $('.top-actions').append(gear, $('#logout'));
  $('#transaction-list').classList.add('scroll-list');
  $('#page-home .page-heading p').textContent = 'Year-to-date totals include foreign transactions converted to your preferred currency.';
  $('#page-accounts .page-heading p').textContent = 'Year-to-date totals include foreign transactions converted to your preferred currency.';
  $('#page-scheduled .card-heading p').textContent = 'Edit schedules or mark them complete to stop future occurrences.';
  const exportLink = $('a[href^="/api/export"]');
  exportLink.href = '/api/export?format=csv'; exportLink.textContent = 'Export CSV';
  const xlsxLink = exportLink.cloneNode(true); xlsxLink.href = '/api/export?format=xlsx'; xlsxLink.textContent = 'Export XLSX'; exportLink.after(xlsxLink);
  const importFile = $('#import-file'); importFile.accept = '.csv,.xlsx';
  const importLabel = importFile.closest('label');
  if (importLabel) importLabel.replaceChildren('Import CSV or XLSX', importFile);
  const adminNav = document.createElement('a'); adminNav.href = '#admin'; adminNav.dataset.page = 'admin'; adminNav.hidden = true; adminNav.innerHTML = '<span>♙</span> Admin';
  $('.nav').append(adminNav);
  const admin = document.createElement('section'); admin.id = 'page-admin'; admin.className = 'page'; admin.hidden = true;
  admin.innerHTML = `<div class="page-heading"><div><div class="eyebrow">ADMINISTRATION</div><h1>Admin <span>✳</span></h1><p>Manage user data and back up the database.</p></div></div><div class="settings-grid"><article class="card form-stack"><h2>User data</h2><label>User<select id="admin-user"><option value="">Select a user</option></select></label><label>Export format<select id="admin-format"><option value="csv">CSV</option><option value="xlsx">XLSX</option></select></label><button class="button secondary" id="admin-export" type="button">Export user data</button><label>Import CSV or XLSX<input id="admin-import" type="file" accept=".csv,.xlsx"></label><button class="button secondary" id="admin-clear" type="button">Clear user data</button></article><article class="card form-stack"><h2>Database backup</h2><p class="muted">Download a backup of the database.</p><button class="button secondary" id="admin-backup" type="button">Download backup</button></article></div>`;
  $('#page-home').insertAdjacentHTML('afterbegin', '<div id="blocked-warning" class="blocked-warning" role="alert" hidden>Your account is blocked. Your dashboard is read-only; please contact an administrator.</div>');
  admin.querySelector('#admin-clear').insertAdjacentHTML('afterend', '<h2>Account status</h2><button class="button secondary" type="button" data-admin-status="blocked">Block user</button><button class="button secondary" type="button" data-admin-status="active">Unblock user</button><button class="button secondary" type="button" data-admin-status="blacklisted">Blacklist user</button><button class="button secondary" type="button" id="admin-delete">Delete user</button>');
  admin.querySelector('.settings-grid').insertAdjacentHTML('beforeend', '<article class="card form-stack"><h2>Multiple users</h2><label>Users to export<select id="admin-export-users" multiple size="6"></select></label><p class="muted">Hold Ctrl (or Command on Mac) to select multiple users.</p><label>Export format<select id="admin-bulk-format"><option value="csv">CSV</option><option value="xlsx">XLSX</option></select></label><button class="button secondary" id="admin-bulk-export" type="button">Download ZIP</button><label>Import files<input id="admin-bulk-import" type="file" accept=".csv,.xlsx" multiple></label><p class="muted">Files must be named &lt;userid&gt;_&lt;YYYY-MM-DD&gt;.csv or .xlsx.</p><div id="admin-import-results" aria-live="polite"></div></article>');
  $('#page-settings').after(admin);
}
setupControls();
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
  if (state.user?.status === 'blocked' && !((!options.method || options.method === 'GET') && (path === '/api/stats' || path === '/api/transactions?limit=9&offset=0')) && !(path === '/api/auth/logout' && options.method === 'POST')) throw new Error('Your account is blocked and is read-only.');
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
function showAuth() { state.user = null; report.data = null; report.request++; Object.values(breakdowns).forEach(item => { item.request++; item.data = null; item.anchor = new Date(); }); $('[data-page="admin"]').hidden = true; $('#page-admin').hidden = true; $('#admin-user').replaceChildren(new Option('Select a user', '')); $('#admin-export-users').replaceChildren(); $('#admin-import-results').replaceChildren(); $('#app').hidden = true; $('#auth').hidden = false; }
function showApp(user) {
  if (!user.is_admin || state.user?.id !== user.id) { $('#admin-user').replaceChildren(new Option('Select a user', '')); $('#admin-export-users').replaceChildren(); $('#admin-import-results').replaceChildren(); }
  state.user = user;
  const blocked = user.status === 'blocked';
  $('#app').classList.toggle('blocked', blocked);
  $('#blocked-warning').hidden = !blocked;
  ['year', 'month'].forEach(period => { $(`#breakdown-${period}-chart`).closest('.breakdown-card').hidden = blocked; });
  $('[data-page="admin"]').hidden = !user.is_admin || blocked;
  if (blocked && $('#transaction-dialog').open) $('#transaction-dialog').close();
  $('#auth').hidden = true;
  $('#app').hidden = false;
  const name = user.name || user.userid || 'there';
  $('#greeting').innerHTML = `Hello, ${escapeHTML(name.split(' ')[0])} <span>✳</span>`;
  $('#avatar').textContent = name.charAt(0).toUpperCase();
  $('#avatar').title = name;
  setTheme(user.theme || 'Light');
  const form = $('#profile-form');
  ['name', 'email', 'address', 'country', 'currency'].forEach(key => { form.elements[key].value = user[key] || (key === 'currency' ? 'USD' : ''); });
  $$('#email-export-form input, #email-summary-form input').forEach(input => { input.value = user.email || ''; });
  navigate();
  refresh();
}
function navigate() {
  const page = location.hash.slice(1);
  const current = state.user?.status !== 'blocked' && (['home', 'transactions', 'statistics', 'accounts', 'scheduled', 'settings'].includes(page) || (page === 'admin' && state.user?.is_admin)) ? page : 'home';
  $$('.page').forEach(section => { section.hidden = section.id !== `page-${current}`; });
  $$('.nav a').forEach(link => { link.classList.toggle('active', link.dataset.page === current); });
  $('.topbar-title').innerHTML = `${{ home: 'The overview', transactions: 'Transactions', statistics: 'Statistics', accounts: 'Accounts', scheduled: 'Scheduled', settings: 'Settings', admin: 'Admin' }[current]} <span>✳</span>`;
  if ((current === 'home' || current === 'statistics') && state.stats) requestAnimationFrame(drawCharts);
  if (current === 'transactions' && state.user) { state.offset = 0; loadTransactions(); }
  if (current === 'scheduled' && state.user) loadRecurring();
  if (current === 'admin') loadAdminUsers();
}
async function loadAdminUsers() {
  const user = state.user;
  try {
    const data = await api('/api/admin/users');
    if (state.user !== user || !state.user?.is_admin) return;
    const users = Array.isArray(data) ? data : data?.users;
    if (!Array.isArray(users)) throw new Error('Unexpected users response.');
    const select = $('#admin-user'); const selected = select.value;
    select.replaceChildren(new Option('Select a user', ''));
    users.forEach(item => select.add(new Option([item.name, item.userid || item.email].filter(Boolean).join(' — ') || String(item.id), item.id)));
    select.value = users.some(item => String(item.id) === selected) ? selected : '';
    const multi = $('#admin-export-users'); const selectedIds = new Set([...multi.selectedOptions].map(option => option.value));
    multi.replaceChildren();
    users.forEach(item => { const option = new Option([item.name, item.userid || item.email].filter(Boolean).join(' — ') || String(item.id), item.id); option.selected = selectedIds.has(String(item.id)); multi.add(option); });
  } catch (error) { handleError(error); }
}
function selectedAdminUser() {
  if (!state.user?.is_admin) throw new Error('Admin access required.');
  const id = $('#admin-user').value;
  if (!id) throw new Error('Please select a user.');
  return encodeURIComponent(id);
}
async function downloadFile(path, filename, options = {}) {
  if (state.user?.status === 'blocked') throw new Error('Your account is blocked and is read-only.');
  const response = await fetch(path, { credentials: 'same-origin', ...options });
  if (!response.ok) {
    const text = await response.text(); let message = text;
    try { const data = JSON.parse(text); message = data.error || data.message; } catch {}
    const error = new Error(message || `Request failed (${response.status})`); error.status = response.status; throw error;
  }
  const url = URL.createObjectURL(await response.blob());
  const nameMatch = response.headers.get('Content-Disposition')?.match(/filename=(?:"([^"\\]+)"|([^;\s]+))/i);
  const serverName = nameMatch?.[1] || nameMatch?.[2];
  const link = document.createElement('a'); link.href = url; link.download = serverName || filename; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function empty(message) { return `<div class="empty">${escapeHTML(message)}</div>`; }
function foreignLabel(code) {
  return code && state.user?.currency && code !== state.user.currency ? `<span class="foreign-label">Foreign currency: ${escapeHTML(code)}</span>` : '';
}
function transactionRows(items, recurring = false) {
  if (!items.length) return empty(recurring ? 'No scheduled transactions yet.' : 'No transactions yet. Add one to get started.');
  return items.map((item, index) => {
    const income = String(item.type).toLowerCase() === 'income';
    const date = item.date || '';
    const detail = recurring ? [item.repeat, item.end_date ? `until ${item.end_date}` : ''].filter(Boolean).join(' · ') : [item.category, item.account].filter(Boolean).join(' · ');
    const editable = !recurring && state.user?.status !== 'blocked' && Object.hasOwn(item, 'recurring_id') && item.recurring_id == null;
    return `<div class="transaction-row"><div class="transaction-icon">${income ? '↙' : '↗'}</div><div class="transaction-info"><strong>${escapeHTML(item.description || item.category || 'Transaction')}</strong><small>${escapeHTML(detail)}</small>${foreignLabel(item.currency)}</div><div class="transaction-amount ${income ? 'income' : ''}">${income ? '+' : '−'}${escapeHTML(money(item.amount, item.currency || currency()))}<small>${escapeHTML(date)}</small></div>${editable ? `<button type="button" class="button secondary transaction-edit" data-transaction-edit="${index}" aria-label="Edit transaction">Edit</button>` : ''}</div>`;
  }).join('');
}
async function loadTransactions() {
  if (state.loading) return;
  state.loading = true;
  try {
    const items = await api(`/api/transactions?limit=${state.limit + 1}&offset=${state.offset}`);
    if (!Array.isArray(items)) throw new Error('Unexpected transactions response.');
    const rows = items.slice(0, state.limit);
    if (!state.offset) state.transactionItems = rows;
    else state.transactionItems.push(...rows);
    $('#transaction-list').innerHTML = transactionRows(state.transactionItems);
    state.offset += rows.length; state.more = items.length > state.limit;
    $('#next').disabled = !state.more;
    $('#page-number').textContent = `${state.offset} loaded`;
  } catch (error) { handleError(error); } finally { state.loading = false; if (state.reloadTransactions) { state.reloadTransactions = false; state.offset = 0; loadTransactions(); } }
}
async function loadRecent() {
  try {
    const items = await api('/api/transactions?limit=9&offset=0');
    if (!Array.isArray(items)) throw new Error('Unexpected transactions response.');
    state.recentItems = items;
    $('#recent-list').innerHTML = transactionRows(items);
  } catch (error) { handleError(error); }
}
async function loadRecurring() {
  try {
    const items = await api('/api/recurring');
    if (!Array.isArray(items)) throw new Error('Unexpected scheduled transactions response.');
    state.recurringItems = items;
    $('#recurring-list').innerHTML = items.length ? `<div class="table-scroll"><table><thead><tr><th>Type</th><th>Category</th><th>Account</th><th>Amount</th><th>Start</th><th>Repeat</th><th>End</th><th>Status</th><th>Actions</th></tr></thead><tbody>${items.map((item, index) => `<tr><td>${escapeHTML(item.type)}</td><td>${escapeHTML(item.category)}</td><td>${escapeHTML(item.account)}</td><td>${escapeHTML(money(item.amount, item.currency))}${foreignLabel(item.currency)}</td><td>${escapeHTML(item.date)}</td><td>${escapeHTML(item.repeat)}</td><td>${escapeHTML(item.end_date || 'No end date')}</td><td>${item.completed_on ? 'Completed' : 'Active'}</td><td><div class="recurring-actions"><button type="button" class="button secondary" data-recurring-edit="${index}">Edit</button>${item.completed_on ? '' : `<button type="button" class="button secondary" data-recurring-complete="${index}">Mark complete</button>`}</div></td></tr>`).join('')}</tbody></table></div>` : empty('No scheduled transactions yet.');
  } catch (error) { handleError(error); }
}
async function loadStats() {
  try {
    state.stats = await api('/api/stats');
    if (!state.stats || typeof state.stats !== 'object') throw new Error('Unexpected statistics response.');
    renderStats();
    if (state.user?.status !== 'blocked') ['year', 'month'].forEach(loadBreakdown);
  } catch (error) { handleError(error); }
}
function refresh() { loadStats(); if (state.user?.status !== 'blocked') loadReport(); loadRecent(); if (!$('#page-transactions').hidden) { if (state.loading) state.reloadTransactions = true; else { state.offset = 0; loadTransactions(); } } else state.offset = 0; if (!$('#page-scheduled').hidden) loadRecurring(); }
function renderStats() {
  const stats = state.stats;
  $('#stats-cards').innerHTML = [['balance', 'YTD balance', '◈', 'Income minus expenses'], ['income', 'YTD income', '↙', 'Money coming in'], ['expenses', 'YTD expenses', '↗', 'Money going out']].map(([key, title, icon, note]) => `<article class="card stat ${key}"><div class="stat-top"><span>${title}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${escapeHTML(money(stats[key]))}</div><div class="stat-note">${note}</div></article>`).join('');
  const accounts = stats.accounts || [];
  $('#account-list').innerHTML = accounts.length ? accounts.map(account => `<article class="card account-card"><div class="stat-top"><span>${escapeHTML(account.account)}</span><span class="stat-icon">▤</span></div><div class="stat-value">${escapeHTML(money(account.balance))}</div><div class="account-meta"><span>Income<strong>${escapeHTML(money(account.income))}</strong></span><span>Expenses<strong>${escapeHTML(money(account.expenses))}</strong></span></div></article>`).join('') : `<div class="card">${empty('Your accounts will appear here when you add transactions.')}</div>`;
  const periods = stats.periods || {};
  $('#period-list').innerHTML = [['month', 'This month'], ['ytd', 'Year to date'], ['monthly_average', 'Monthly average'], ['yearly_average', 'Yearly average']].map(([key, label]) => `<div class="period"><h3>${label}</h3>${['income', 'expenses', 'balance'].map(field => `<p><span>${field[0].toUpperCase() + field.slice(1)}</span><strong>${escapeHTML(money(periods[key]?.[field]))}</strong></p>`).join('')}</div>`).join('');
  const categories = (stats.categories || []).filter(item => String(item.type).toLowerCase() === 'expense' && Number(item.total) > 0);
  $('#donut-total').textContent = money(categories.reduce((sum, item) => sum + Number(item.total), 0));
  $('#category-legend').innerHTML = categories.length ? categories.map((item, index) => `<div class="category-row"><i style="background:${colors[index % colors.length]}"></i>${escapeHTML(item.category)}<strong>${escapeHTML(money(item.total))}</strong></div>`).join('') : empty('No expenses to display yet.');
  if (!$('#page-home').hidden || !$('#page-statistics').hidden) requestAnimationFrame(drawCharts);
}
async function loadReport() {
  const sizes = { month: 1, quarter: 3, 'half-year': 6, year: 12 };
  const size = sizes[report.period], year = report.anchor.getFullYear();
  const month = Math.floor(report.anchor.getMonth() / size) * size;
  const start = new Date(year, month, 1), end = new Date(year, month + size - 1, 1), now = new Date();
  const format = date => date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  $('#report-label').textContent = size === 1 ? format(start) : `${format(start)} – ${format(end)}`;
  $('#report-next').disabled = start.getFullYear() === now.getFullYear() && Math.floor(now.getMonth() / size) * size === month;
  const current = ++report.request;
  $('#statistics-charts').hidden = true;
  try {
    const data = await api(`/api/stats?period=${report.period}&date=${year}-${String(month + 1).padStart(2, '0')}-01`);
    if (current !== report.request) return;
    report.data = data;
    $('#statistics-charts').hidden = false;
    const foreign = data.foreign_totals || [];
    $('#foreign-expenses').innerHTML = `<div class="card-heading"><div><h2>Foreign currency income and expenses</h2><p>For the selected period. Converted amounts are included in totals and use transaction-date rates.</p></div></div>${foreign.length ? `<div class="foreign-expense-list">${foreign.map(item => `<div class="foreign-expense-row"><strong>${escapeHTML(item.type)} · ${escapeHTML(item.currency)}</strong><span>${escapeHTML(money(item.total, item.currency))}</span><span>Converted: ${escapeHTML(money(item.converted_total))}</span></div>`).join('')}</div>` : empty('No foreign currency income or expenses in this period.')}`;
    $('#statistics-totals').innerHTML = [['income', 'Income'], ['expenses', 'Expenses'], ['balance', 'Balance']].map(([key, label]) => `<article class="card statistics-total"><div class="stat-top">${label}</div><div class="stat-value ${key === 'balance' ? (Number(data[key]) < 0 ? 'negative-balance' : 'positive-balance') : key === 'expenses' ? 'expense-value' : ''}">${escapeHTML(money(data[key]))}</div></article>`).join('');
    [['Expense', 'donut', 'category'], ['Income', 'income', 'income']].forEach(([kind, totalId, legendId]) => {
      const items = (data.categories || []).filter(item => item.type === kind && Number(item.total) > 0);
      $(`#stats-${totalId}-total`).textContent = money(items.reduce((sum, item) => sum + Number(item.total), 0));
      $(`#stats-${legendId}-legend`).innerHTML = items.length ? items.map((item, index) => `<div class="category-row"><i style="background:${colors[index % colors.length]}"></i>${escapeHTML(item.category)}<strong>${escapeHTML(money(item.total))}</strong></div>`).join('') : empty(`No ${kind.toLowerCase()} to display.`);
    });
    if (!$('#page-statistics').hidden) requestAnimationFrame(drawCharts);
  } catch (error) { if (current === report.request) handleError(error); }
}
$('#report-period').addEventListener('change', event => { report.period = event.target.value; report.anchor = new Date(); loadReport(); });
$('#report-previous').addEventListener('click', () => { const size = { month: 1, quarter: 3, 'half-year': 6, year: 12 }[report.period]; report.anchor = new Date(report.anchor.getFullYear(), Math.floor(report.anchor.getMonth() / size) * size - size, 1); loadReport(); });
$('#report-next').addEventListener('click', () => { const size = { month: 1, quarter: 3, 'half-year': 6, year: 12 }[report.period]; report.anchor = new Date(report.anchor.getFullYear(), Math.floor(report.anchor.getMonth() / size) * size + size, 1); loadReport(); });
function breakdownKey(period, date) {
  const year = String(date.getFullYear()).padStart(4, '0');
  return period === 'year' ? year : `${year}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}
function breakdownPeriods(period) {
  return [...new Set((state.stats?.available_months || []).map(value => period === 'year' ? value.slice(0, 4) : value))].sort();
}
async function loadBreakdown(period) {
  const item = breakdowns[period], key = breakdownKey(period, item.anchor), current = ++item.request;
  const buttons = $$(`[data-breakdown="${period}"]`);
  buttons.forEach(button => { button.disabled = true; });
  $(`#breakdown-${period}-label`).textContent = period === 'year' ? key : item.anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  item.data = null;
  $(`#breakdown-${period}-total`).textContent = '—';
  $(`#breakdown-${period}-legend`).innerHTML = empty('Loading…');
  $(`#breakdown-${period}-summary`).replaceChildren();
  if (!$('#page-home').hidden) requestAnimationFrame(drawCharts);
  try {
    const data = await api(`/api/stats?period=${period}&date=${period === 'year' ? key + '-01-01' : key + '-01'}`);
    if (current !== item.request) return;
    item.data = data;
    const entries = (data.categories || []).filter(entry => entry.type === 'Expense' && Number(entry.total) > 0);
    $(`#breakdown-${period}-total`).textContent = money(data.expenses);
    $(`#breakdown-${period}-legend`).innerHTML = entries.length ? entries.map((entry, index) => `<div class="category-row"><i style="background:${colors[index % colors.length]}"></i>${escapeHTML(entry.category)}<strong>${escapeHTML(money(entry.total))}</strong></div>`).join('') : empty('No expenses to display.');
    $(`#breakdown-${period}-summary`).innerHTML = `<span>Income <strong>${escapeHTML(money(data.income))}</strong></span><span>Expenses <strong>${escapeHTML(money(data.expenses))}</strong></span>`;
    const periods = breakdownPeriods(period);
    buttons.forEach(button => { button.disabled = !periods.some(value => Number(button.dataset.direction) < 0 ? value < key : value > key); });
    if (!$('#page-home').hidden) requestAnimationFrame(drawCharts);
  } catch (error) { if (current === item.request) { item.data = null; $(`#breakdown-${period}-total`).textContent = '—'; $(`#breakdown-${period}-legend`).innerHTML = empty('Unable to load this breakdown.'); $(`#breakdown-${period}-summary`).replaceChildren(); handleError(error); } }
}
$$('[data-breakdown]').forEach(button => button.addEventListener('click', () => {
  const period = button.dataset.breakdown, item = breakdowns[period], key = breakdownKey(period, item.anchor);
  const candidates = breakdownPeriods(period).filter(value => Number(button.dataset.direction) < 0 ? value < key : value > key);
  const target = Number(button.dataset.direction) < 0 ? candidates.at(-1) : candidates[0];
  if (target) { const [year, month = '01'] = target.split('-'); item.anchor = new Date(Number(year), Number(month) - 1, 1); loadBreakdown(period); }
}));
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
  const prefix = $('#page-statistics').hidden ? '' : 'stats-';
  const chartStats = prefix ? report.data : state.stats;
  if (!chartStats) return;
  const monthly = chartStats.monthly || [];
  const flow = prepareCanvas($(`#${prefix}flow-chart`));
  $(`#${prefix}flow-empty`).hidden = monthly.some(item => Number(item.income) || Number(item.expenses));
  if (flow && monthly.length) {
    const { ctx, width, height } = flow; const data = monthly.slice(-12); const max = Math.max(1, ...data.flatMap(item => [Number(item.income) || 0, Number(item.expenses) || 0]));
    const left = 42, bottom = 25, top = 12, plot = height - bottom - top, step = (width - left - 5) / data.length;
    ctx.font = '10px sans-serif'; ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) { const y = top + plot * i / 4; ctx.strokeStyle = '#e8ede7'; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(width, y); ctx.stroke(); ctx.fillStyle = '#99a59a'; ctx.fillText(new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(max * (4 - i) / 4), left - 7, y + 3); }
    data.forEach((item, i) => { const x = left + step * i + step / 2; const bar = Math.min(18, step * .27); [item.income, item.expenses].forEach((value, j) => { const h = Math.max(0, Number(value) || 0) / max * plot; ctx.fillStyle = j ? '#c9dc9d' : '#315c43'; ctx.fillRect(x + (j ? 2 : -bar - 2), top + plot - h, bar, h); }); ctx.fillStyle = '#99a59a'; ctx.textAlign = 'center'; ctx.fillText(String(item.month || '').slice(0, 7), x, height - 5, Math.max(step - 2, 1)); });
  }
  const donut = prepareCanvas($(`#${prefix}category-chart`));
  if (donut) {
    const { ctx, width, height } = donut; const categories = (chartStats.categories || []).filter(item => String(item.type).toLowerCase() === 'expense' && Number(item.total) > 0); const total = categories.reduce((sum, item) => sum + Number(item.total), 0); let angle = -Math.PI / 2;
    ctx.lineWidth = 22; ctx.strokeStyle = '#edf1e9'; ctx.beginPath(); ctx.arc(width / 2, height / 2, Math.min(width, height) / 2 - 13, 0, Math.PI * 2); ctx.stroke();
    categories.forEach((item, i) => { const end = angle + Number(item.total) / total * Math.PI * 2; ctx.strokeStyle = colors[i % colors.length]; ctx.beginPath(); ctx.arc(width / 2, height / 2, Math.min(width, height) / 2 - 13, angle, end); ctx.stroke(); angle = end; });
  }
  if (prefix) {
    const income = prepareCanvas($('#stats-income-chart'));
    if (income) {
      const { ctx, width, height } = income; const items = (chartStats.categories || []).filter(item => String(item.type).toLowerCase() === 'income' && Number(item.total) > 0); const total = items.reduce((sum, item) => sum + Number(item.total), 0); let angle = -Math.PI / 2;
      ctx.lineWidth = 22; ctx.strokeStyle = '#edf1e9'; ctx.beginPath(); ctx.arc(width / 2, height / 2, Math.min(width, height) / 2 - 13, 0, Math.PI * 2); ctx.stroke();
      items.forEach((item, i) => { const end = angle + Number(item.total) / total * Math.PI * 2; ctx.strokeStyle = colors[i % colors.length]; ctx.beginPath(); ctx.arc(width / 2, height / 2, Math.min(width, height) / 2 - 13, angle, end); ctx.stroke(); angle = end; });
    }
    const line = prepareCanvas($('#stats-line-chart'));
    if (line) drawLineChart(line.ctx, line.width, line.height, monthly);
  } else {
    ['year', 'month'].forEach(period => {
      const canvas = prepareCanvas($(`#breakdown-${period}-chart`));
      if (!canvas) return;
      const { ctx, width, height } = canvas, entries = (breakdowns[period].data?.categories || []).filter(entry => entry.type === 'Expense' && Number(entry.total) > 0);
      const total = entries.reduce((sum, entry) => sum + Number(entry.total), 0); let angle = -Math.PI / 2;
      ctx.lineWidth = 22; ctx.strokeStyle = '#edf1e9'; ctx.beginPath(); ctx.arc(width / 2, height / 2, Math.min(width, height) / 2 - 13, 0, Math.PI * 2); ctx.stroke();
      entries.forEach((entry, index) => { const end = angle + Number(entry.total) / total * Math.PI * 2; ctx.strokeStyle = colors[index % colors.length]; ctx.beginPath(); ctx.arc(width / 2, height / 2, Math.min(width, height) / 2 - 13, angle, end); ctx.stroke(); angle = end; });
    });
  }
}
function drawLineChart(ctx, width, height, data) {
  if (!data.length) return;
  const left = 42, right = 12, top = 14, bottom = 25, plot = height - top - bottom;
  const max = Math.max(1, ...data.flatMap(item => [Number(item.income) || 0, Number(item.expenses) || 0]));
  ctx.font = '10px sans-serif'; ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) { const y = top + plot * i / 4; ctx.strokeStyle = '#e8ede7'; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(width - right, y); ctx.stroke(); ctx.fillStyle = '#879088'; ctx.fillText(new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(max * (4 - i) / 4), left - 7, y + 3); }
  const x = i => left + (width - left - right) * i / Math.max(1, data.length - 1);
  [['income', '#315c43'], ['expenses', '#e88b32']].forEach(([key, color]) => { ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath(); data.forEach((item, i) => { const y = top + plot * (1 - (Number(item[key]) || 0) / max); if (i) ctx.lineTo(x(i), y); else ctx.moveTo(x(i), y); }); ctx.stroke(); });
  ctx.fillStyle = '#879088'; ctx.textAlign = 'center'; data.forEach((item, i) => ctx.fillText(String(item.month || '').slice(5, 7), x(i), height - 5));
}
function summaryImage() {
  if (!state.stats) throw new Error('Statistics are not available yet.');
  const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 920; const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f6f7f3'; ctx.fillRect(0, 0, 1200, 920); ctx.fillStyle = '#264d3a'; ctx.fillRect(0, 0, 1200, 140);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 42px sans-serif'; ctx.fillText('✳  ledgerly.', 70, 88); ctx.fillStyle = '#879088'; ctx.font = '20px sans-serif'; ctx.fillText('YOUR FINANCIAL SNAPSHOT · YEAR TO DATE', 70, 215);
  ctx.fillStyle = '#202b24'; ctx.font = 'bold 42px sans-serif'; ctx.fillText('A little more clarity.', 70, 280);
  [['BALANCE', state.stats.balance], ['INCOME', state.stats.income], ['EXPENSES', state.stats.expenses]].forEach(([label, value], i) => { const x = 70 + i * 365; ctx.fillStyle = '#fff'; ctx.fillRect(x, 330, 330, 155); ctx.fillStyle = '#879088'; ctx.font = 'bold 16px sans-serif'; ctx.fillText(label, x + 24, 375); ctx.fillStyle = '#264d3a'; ctx.font = 'bold 31px sans-serif'; ctx.fillText(money(value), x + 24, 435, 280); });
  ctx.fillStyle = '#202b24'; ctx.font = 'bold 20px sans-serif'; ctx.fillText('Monthly income and expenses', 70, 535);
  ctx.font = '16px sans-serif'; ctx.fillStyle = '#315c43'; ctx.fillText('■ Income', 780, 535); ctx.fillStyle = '#e88b32'; ctx.fillText('■ Expenses', 910, 535);
  ctx.save(); ctx.translate(70, 555); drawLineChart(ctx, 1060, 260, state.stats.monthly || []); ctx.restore();
  ctx.fillStyle = '#879088'; ctx.font = '18px sans-serif'; ctx.fillText(`Your money, in focus  •  ${new Date().toLocaleDateString()}`, 70, 875);
  return canvas.toDataURL('image/png');
}
function setTheme(value) {
  document.documentElement.dataset.theme = value.toLowerCase();
  $('#theme').value = value;
}

$$('[data-auth]').forEach(button => button.addEventListener('click', () => {
  const view = button.dataset.auth;
  $$('#auth .auth-tabs button').forEach(tab => tab.classList.toggle('active', tab.dataset.auth === view));
  ['login', 'register', 'recovery'].forEach(name => { $(`#${name}-form`).hidden = name !== view; });
  $('#recovery-message').hidden = true;
  $('#auth-title').textContent = view === 'register' ? 'Let’s get started.' : view === 'recovery' ? 'Reset your password.' : 'Good to see you again.';
  $('#auth-subtitle').textContent = view === 'register' ? 'A clearer picture starts here.' : view === 'recovery' ? 'Tell us a little about your account.' : 'Pick up right where you left off.';
}));
['login', 'register'].forEach(action => $(`#${action}-form`).addEventListener('submit', async event => {
  event.preventDefault(); const button = event.currentTarget.querySelector('[type=submit]'); button.disabled = true;
  try { await api(`/api/auth/${action}`, { method: 'POST', body: formObject(event.currentTarget) }); showApp(await api('/api/me')); }
  catch (error) { handleError(error); } finally { button.disabled = false; }
}));
$('#recovery-form').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('[type=submit]'); const message = $('#recovery-message'); button.disabled = true; message.hidden = true;
  try {
    const data = await api('/api/password-recovery', { method: 'POST', body: formObject(form) });
    message.textContent = data?.message || 'If your details match an account, a password reset link will be emailed.'; message.hidden = false;
  } catch (error) { notify(error.message || 'Something went wrong. Please try again.', true); } finally { button.disabled = false; }
});
$('#logout').addEventListener('click', async () => { try { await api('/api/auth/logout', { method: 'POST' }); state.stats = null; state.offset = 0; showAuth(); } catch (error) { handleError(error); } });
window.addEventListener('hashchange', navigate);
window.addEventListener('resize', () => { if (!$('#page-home').hidden || !$('#page-statistics').hidden) drawCharts(); });
$('#previous').hidden = true;
$('#next').textContent = 'Load more ↓';
$('#next').addEventListener('click', () => { if (state.more) loadTransactions(); });
$('#transaction-list').addEventListener('scroll', event => { const list = event.currentTarget; if (state.more && list.scrollTop + list.clientHeight >= list.scrollHeight - 40) loadTransactions(); });
function openTransaction(recurring, item = null) {
  state.recurring = recurring; state.editingItem = item; const form = $('#transaction-form'); form.reset();
  form.querySelectorAll('.custom-category').forEach(element => element.remove());
  if (item?.category && !categories.includes(item.category)) {
    const label = document.createElement('label'); label.className = 'choice custom-category';
    const radio = document.createElement('input'); radio.type = 'radio'; radio.name = 'category'; radio.value = item.category; radio.required = true;
    const text = document.createElement('span'); text.textContent = item.category;
    label.append(radio, text); form.querySelector('[name="category"]').closest('.choice-grid').append(label);
  }
  const now = new Date(); form.elements.date.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  form.elements.currency.value = currency(); $('#recurring-fields').hidden = !recurring;
  form.elements.end_date.required = false;
  if (item) ['type', 'date', 'amount', 'currency', 'category', 'account', 'description', 'note', ...(recurring ? ['repeat', 'end_date'] : [])].forEach(key => { form.elements[key].value = item[key] ?? ''; });
  if (item) form.elements.type.value = String(item.type).toLowerCase();
  $('#dialog-title').textContent = item ? (recurring ? 'Edit schedule' : 'Edit transaction') : recurring ? 'Add schedule' : 'Add transaction';
  $('#dialog-description').textContent = recurring ? 'Make room for the things that repeat.' : 'Every entry brings the picture into focus.';
  form.querySelector('[type=submit]').textContent = item && recurring ? 'Save schedule ↗' : recurring ? 'Add schedule ↗' : 'Save transaction ↗';
  $('#transaction-dialog').showModal();
}
$$('[data-open-transaction]').forEach(button => button.addEventListener('click', () => openTransaction(false)));
[['#recent-list', 'recentItems'], ['#transaction-list', 'transactionItems']].forEach(([selector, key]) => {
  $(selector).addEventListener('click', event => {
    const button = event.target.closest('[data-transaction-edit]');
    const item = button && state[key][Number(button.dataset.transactionEdit)];
    if (item && state.user?.status !== 'blocked' && Object.hasOwn(item, 'recurring_id') && item.recurring_id == null) openTransaction(false, item);
  });
});
$('#open-recurring').addEventListener('click', () => openTransaction(true));
$('#recurring-list').addEventListener('click', async event => {
  const edit = event.target.closest('[data-recurring-edit]');
  const complete = event.target.closest('[data-recurring-complete]');
  if (edit) { const item = state.recurringItems[Number(edit.dataset.recurringEdit)]; if (item) openTransaction(true, item); return; }
  if (!complete) return;
  const item = state.recurringItems[Number(complete.dataset.recurringComplete)]; if (!item || item.completed_on) return;
  complete.disabled = true;
  try { await api(`/api/recurring/${encodeURIComponent(item.id)}/complete`, { method: 'POST' }); notify('Schedule marked complete.'); refresh(); }
  catch (error) { handleError(error); } finally { complete.disabled = false; }
});
$$('#transaction-dialog .close').forEach(button => button.addEventListener('click', () => $('#transaction-dialog').close()));
$('#transaction-form').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.currentTarget; const body = formObject(form); body.amount = Number(body.amount); body.currency = body.currency.toUpperCase();
  if (!state.recurring) { delete body.repeat; delete body.end_date; }
  if (body.end_date && body.end_date < body.date) { notify('End date must be on or after the start date.', true); return; }
  const button = form.querySelector('[type=submit]'); button.disabled = true;
  const item = state.editingItem;
  const endpoint = state.recurring ? '/api/recurring' : '/api/transactions';
  try { await api(item ? `${endpoint}/${encodeURIComponent(item.id)}` : endpoint, { method: item ? 'PUT' : 'POST', body }); $('#transaction-dialog').close(); notify(item ? (state.recurring ? 'Schedule updated.' : 'Transaction updated.') : state.recurring ? 'Schedule added.' : 'Transaction added.'); refresh(); }
  catch (error) { handleError(error); } finally { button.disabled = false; }
});
$('#profile-form').addEventListener('submit', async event => {
  event.preventDefault(); const body = formObject(event.currentTarget); body.currency = body.currency.toUpperCase();
  try { await api('/api/me', { method: 'PUT', body }); state.user = await api('/api/me'); showApp(state.user); notify('Settings saved.'); } catch (error) { handleError(error); }
});
$('#theme').addEventListener('change', async event => {
  const value = event.target.value;
  try { state.user = { ...state.user, ...await api('/api/me', { method: 'PUT', body: { theme: value } }) }; setTheme(state.user.theme); notify('Theme saved.'); }
  catch (error) { setTheme(state.user?.theme || 'Light'); handleError(error); }
});
$('#import-file').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return; const body = new FormData(); body.append('file', file);
  try { const result = await api('/api/import', { method: 'POST', body }); state.offset = 0; notify(`Imported ${result.imported}; skipped ${result.duplicates} duplicates.`); refresh(); } catch (error) { handleError(error); } finally { event.target.value = ''; }
});
$('#admin-export').addEventListener('click', async event => {
  const button = event.currentTarget;
  try { const id = selectedAdminUser(); const format = $('#admin-format').value; button.disabled = true; await downloadFile(`/api/admin/users/${id}/export?format=${format}`, `user-${id}.${format}`); }
  catch (error) { handleError(error); } finally { button.disabled = false; }
});
$('#admin-import').addEventListener('change', async event => {
  const input = event.currentTarget; const file = input.files[0]; if (!file) return;
  try { const id = selectedAdminUser(); const body = new FormData(); body.append('file', file); input.disabled = true; const result = await api(`/api/admin/users/${id}/import`, { method: 'POST', body }); notify(`Imported ${result.imported}; skipped ${result.duplicates} duplicates.`); refresh(); }
  catch (error) { handleError(error); } finally { input.disabled = false; input.value = ''; }
});
$('#admin-bulk-export').addEventListener('click', async event => {
  const button = event.currentTarget;
  try {
    if (!state.user?.is_admin) throw new Error('Admin access required.');
    const userIds = [...$('#admin-export-users').selectedOptions].map(option => Number(option.value));
    if (!userIds.length) throw new Error('Please select at least one user to export.');
    button.disabled = true;
    await downloadFile('/api/admin/export', 'user-data.zip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_ids: userIds, format: $('#admin-bulk-format').value }) });
  } catch (error) { handleError(error); } finally { button.disabled = false; }
});
$('#admin-bulk-import').addEventListener('change', async event => {
  const input = event.currentTarget; const files = [...input.files]; if (!files.length) return;
  const results = $('#admin-import-results'); results.replaceChildren();
  try {
    if (!state.user?.is_admin) throw new Error('Admin access required.');
    const body = new FormData(); files.forEach(file => body.append('files', file)); input.disabled = true;
    const data = await api('/api/admin/import', { method: 'POST', body });
    const entries = data?.results ?? data;
    const list = document.createElement('ul');
    const items = Array.isArray(entries) ? entries.map((value, index) => [files[index]?.name || `File ${index + 1}`, value]) : entries && typeof entries === 'object' ? Object.entries(entries) : [];
    if (!items.length) throw new Error('Import returned no per-file results.');
    items.forEach(([name, value]) => {
      const item = document.createElement('li');
      if (value && typeof value === 'object') {
        const label = value.filename || value.file || name;
        const details = Object.entries(value).filter(([key]) => key !== 'filename' && key !== 'file').map(([key, detail]) => `${key.replace(/_/g, ' ')}: ${typeof detail === 'object' ? JSON.stringify(detail) : detail}`).join(' · ');
        item.textContent = `${label}: ${details || 'No details returned'}`;
      } else item.textContent = `${name}: ${String(value)}`;
      list.append(item);
    });
    const heading = document.createElement('strong'); heading.textContent = 'Import results'; results.append(heading, list); refresh();
  } catch (error) { results.textContent = `Import failed: ${error.message}`; handleError(error); } finally { input.disabled = false; input.value = ''; }
});
$('#admin-clear').addEventListener('click', async event => {
  const button = event.currentTarget;
  try {
    const id = selectedAdminUser(); const select = $('#admin-user');
    if (!confirm(`Clear data for ${select.selectedOptions[0].textContent}? This cannot be undone.`)) return;
    button.disabled = true; await api(`/api/admin/users/${id}/data`, { method: 'DELETE' }); notify('User data cleared.'); refresh();
  } catch (error) { handleError(error); } finally { button.disabled = false; }
});
$('#admin-backup').addEventListener('click', async event => {
  const button = event.currentTarget;
  try { if (!state.user?.is_admin) throw new Error('Admin access required.'); button.disabled = true; await downloadFile('/api/admin/backup', 'finance-backup.sqlite3'); }
  catch (error) { handleError(error); } finally { button.disabled = false; }
});
$$('[data-admin-status]').forEach(button => button.addEventListener('click', async () => {
  try {
    const id = selectedAdminUser(); const status = button.dataset.adminStatus; const name = $('#admin-user').selectedOptions[0].textContent;
    if (!confirm(`Set ${name} to ${status}?`)) return;
    button.disabled = true;
    await api(`/api/admin/users/${id}/status`, { method: 'POST', body: { status } });
    notify('User status updated.');
    if (decodeURIComponent(id) === String(state.user.id)) {
      if (status === 'blacklisted') { state.stats = null; showAuth(); }
      else showApp({ ...state.user, status });
    }
    else await loadAdminUsers();
  } catch (error) { handleError(error); } finally { button.disabled = false; }
}));
$('#admin-delete').addEventListener('click', async event => {
  const button = event.currentTarget;
  try {
    const id = selectedAdminUser(); const name = $('#admin-user').selectedOptions[0].textContent;
    if (!confirm(`Delete ${name}? This cannot be undone.`)) return;
    button.disabled = true;
    await api(`/api/admin/users/${id}`, { method: 'DELETE' });
    notify('User deleted.');
    if (decodeURIComponent(id) === String(state.user.id)) { state.stats = null; showAuth(); }
    else await loadAdminUsers();
  } catch (error) { handleError(error); } finally { button.disabled = false; }
});
$('#download-summary').addEventListener('click', () => { try { const link = document.createElement('a'); link.href = summaryImage(); link.download = 'ledgerly-summary.png'; link.click(); } catch (error) { handleError(error); } });
[['email-export-form', '/api/email-export'], ['email-summary-form', '/api/email-summary']].forEach(([id, path]) => $(`#${id}`).addEventListener('submit', async event => {
  event.preventDefault(); const body = formObject(event.currentTarget); const button = event.currentTarget.querySelector('button'); button.disabled = true;
  try { if (id === 'email-summary-form') body.image = summaryImage(); await api(path, { method: 'POST', body }); notify('Email sent.'); } catch (error) { handleError(error); } finally { button.disabled = false; }
}));
$('#today').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
setTheme('Light');
api('/api/me').then(showApp).catch(error => { showAuth(); if (error.status !== 401) notify(error.message || 'Unable to connect to the server.', true); });