const hostedApi = window.HELPME_GABI_API_URL;
const tokenKey = 'helpme-gabi-session:' + hostedApi;
let token = '';
if (hostedApi) {
  try {
    token = sessionStorage.getItem(tokenKey) || '';
  } catch {
    // Keep the sign-in in memory when session storage is unavailable.
  }
}

function saveToken(value) {
  token = value;
  try {
    if (value) sessionStorage.setItem(tokenKey, value);
    else sessionStorage.removeItem(tokenKey);
  } catch {
    // The current tab can still sign in and out without browser storage.
  }
}

const $ = (id) => document.getElementById(id);
const credentials = $('credentials');
const ticketDialog = $('ticket-dialog');
const ticketForm = $('ticket-form');
const detailDialog = $('detail-dialog');
const statusForm = $('status-form');
const replyForm = $('reply-form');
const profileForm = $('profile-form');
const profileDialog = $('profile-dialog');
const chatForm = $('chat-form');
const themeToggle = $('theme-toggle');
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
let savedTheme = null;
try {
  savedTheme = localStorage.getItem('helpme-gabi-theme');
} catch {
  // The theme still works during this page session when storage is unavailable.
}

function applyTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  themeToggle.setAttribute('aria-pressed', String(dark));
}

applyTheme(savedTheme ? savedTheme === 'dark' : systemTheme.matches);
themeToggle.addEventListener('click', () => {
  savedTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(savedTheme === 'dark');
  try {
    localStorage.setItem('helpme-gabi-theme', savedTheme);
  } catch {
    // Keep the current selection for this page session.
  }
});
systemTheme.addEventListener('change', (event) => {
  if (!savedTheme) applyTheme(event.matches);
});
const states = ['Aberto', 'Em atendimento', 'Resolvido'];

let user = null;
let tickets = [];
let registering = false;
let pendingCategory = '';
let activeTicket = null;
let replyRequest = 0;
let supportView = 'board';

async function api(path, { method = 'GET', data, binary = false } = {}) {
  const headers = { 'X-HelpMeGabi': 'web' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch((hostedApi || '') + '/api/' + path, {
      method, headers, body: JSON.stringify(data), credentials: hostedApi ? 'omit' : 'same-origin'
    });
  } catch {
    throw new Error('Sem conexão com o servidor. Tente novamente.');
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const messages = {
      401: 'Entre na sua conta para continuar.',
      403: 'Seu perfil não tem permissão para esta ação.',
      429: 'Muitas tentativas. Aguarde um minuto e tente novamente.'
    };
    throw Object.assign(new Error(data?.message || messages[response.status] ||
      'Serviço indisponível no momento. Tente novamente.'), { status: response.status });
  }
  return response.status === 204 ? undefined : binary ? response.blob() : response.json();
}

function notice(message = '', success = false) {
  const element = $('notice');
  element.hidden = !message;
  element.textContent = message;
  element.classList.toggle('success', success);
}

function showAccessMode() {
  $('access-title').textContent = registering ? 'Criar conta' : 'Entrar na sua conta';
  $('access-submit').textContent = registering ? 'Cadastrar' : 'Entrar';
  $('switch-access').textContent = registering ? 'Já tenho uma conta' : 'Criar uma conta';
  $('password-help').hidden = !registering;
  credentials.elements.password.autocomplete = registering ? 'new-password' : 'current-password';
  credentials.elements.password.minLength = registering ? 10 : 0;
  $('display-name-field').hidden = !registering;
  credentials.elements.displayName.disabled = !registering;
  credentials.elements.displayName.required = registering;
  $('profile-field').hidden = !registering;
  credentials.elements.profile.disabled = !registering;
  const needsInvite = registering && credentials.elements.profile.value === 'agent';
  $('invite-field').hidden = !needsInvite;
  credentials.elements.inviteCode.disabled = !needsInvite;
  credentials.elements.inviteCode.required = needsInvite;
  if (!needsInvite) credentials.elements.inviteCode.value = '';
}

function showSession() {
  $('access').hidden = !!user;
  $('account').hidden = !user;
  $('dashboard').hidden = !user;
  $('view-modes').hidden = !user?.agent;
  document.body.classList.toggle('support-area', !!user?.agent);
  $('ticket-search').value = '';
  $('filter').value = '';
  renderTickets();
  $('new-ticket').hidden = !user || user.agent;
  $('chat-new-ticket').hidden = !!user?.agent;
  $('area-title').textContent = user ? (user.agent ? 'Área de atendimento' : 'Área do cliente') : 'Central de suporte';
  $('profile-label').textContent = user ? (user.agent ? 'PERFIL ATENDENTE' : 'PERFIL CLIENTE') : 'SUPORTE TÉCNICO';
  $('messages').replaceChildren();
  if (!$('chat').hidden) toggleChat(false);
  showAccount();
  $('page-title').textContent = user ? (user.agent ? 'Fila de atendimento' : 'Meus chamados') : 'Como podemos ajudar?';
  $('page-description').textContent = user
    ? (user.agent ? 'Consulte os chamados e atualize o andamento do atendimento.' : 'Abra um chamado e acompanhe o atendimento.')
    : 'Entre na sua conta para abrir e acompanhar chamados.';
  $('ticket-heading').textContent = user?.agent ? 'Todos os chamados' : 'Acompanhamento';
}

async function loadTickets() {
  try {
    tickets = await api('tickets');
    renderTickets();
  } catch (error) {
    if (error.status === 401) {
      if (hostedApi) saveToken('');
      user = null;
      tickets = [];
      renderTickets();
      showSession();
    } else {
      $('ticket-list').textContent = 'Não foi possível carregar os chamados.';
    }
    notice(error.message);
  }
}

function make(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderTickets() {
  $('stats').replaceChildren(...states.map((state) => {
    const metric = make('div', '', 'metric');
    metric.dataset.status = state;
    metric.append(make('span', state, 'status-label'), make('strong', tickets.filter((ticket) => ticket.status === state).length));
    return metric;
  }));
  const selected = $('filter').value;
  const term = $('ticket-search').value.trim().toLocaleLowerCase('pt-BR');
  const matching = tickets.filter((ticket) => {
    const content = [ticketKey(ticket), ticket.title, ticket.category, user?.agent ? ticket.requester : ''];
    return content.join(' ').toLocaleLowerCase('pt-BR').includes(term);
  });
  const list = $('ticket-list');
  const board = user?.agent && supportView === 'board';
  list.classList.toggle('board', !!board);
  $('board-mode').setAttribute('aria-pressed', String(supportView === 'board'));
  $('list-mode').setAttribute('aria-pressed', String(supportView === 'list'));
  if (board) {
    const columns = selected ? [selected] : states;
    list.replaceChildren(...columns.map((status) => {
      const group = matching.filter((ticket) => ticket.status === status);
      const column = make('section', '', 'board-column');
      column.dataset.status = status;
      const heading = make('h3', status, 'status-label');
      const count = make('span', String(group.length), 'column-count');
      heading.append(count);
      column.append(heading, ...group.map((ticket) => ticketButton(ticket, true)));
      if (!group.length) column.append(make('p', 'Nenhum chamado', 'hint'));
      return column;
    }));
    return;
  }

  const visible = matching.filter((ticket) => !selected || ticket.status === selected);
  list.replaceChildren(...visible.map((ticket) => ticketButton(ticket, false)));
  if (!visible.length) list.append(make('p', selected || term ? 'Nenhum chamado encontrado.' : 'Ainda não há chamados.', 'hint'));
}

function ticketKey(ticket) {
  return 'HG-' + ticket.id;
}

function ticketButton(ticket, board) {
  const button = make('button', '', 'ticket');
  const text = make('div', '');
  text.append(make('small', ticketKey(ticket), 'ticket-key'), make('strong', ticket.title),
    make('small', ticket.category + ' · Prioridade ' + ticket.priority.toLowerCase() +
      (user?.agent ? ' · ' + ticket.requester : '')));
  if (ticket.replyCount) {
    text.append(make('small', ticket.replyCount === 1 ? '1 resposta' : ticket.replyCount + ' respostas', 'reply-count'));
  }
  button.append(text);
  if (!board) {
    const badge = make('span', ticket.status, 'badge');
    badge.dataset.status = ticket.status;
    button.append(badge);
  }
  button.addEventListener('click', () => openDetail(ticket));
  return button;
}

function formError(form, message = '') {
  const element = form.querySelector('.form-error');
  element.hidden = !message;
  element.textContent = message;
}

function openTicket(category = 'Outro') {
  if (!user) {
    pendingCategory = category;
    notice('Entre ou crie uma conta para abrir seu chamado.');
    credentials.elements.email.focus();
    return;
  }
  if (user.agent) {
    $('ticket-heading').focus();
    return;
  }
  ticketForm.reset();
  ticketForm.elements.category.value = category;
  formError(ticketForm);
  ticketDialog.showModal();
}

function openDetail(ticket) {
  activeTicket = ticket;
  $('detail-title').textContent = ticket.title;
  $('detail-key').textContent = ticketKey(ticket);
  $('detail-date').textContent = formatDate(ticket.createdAt);
  $('detail-status').textContent = ticket.status;
  $('detail-status').dataset.status = ticket.status;
  $('detail-priority').textContent = ticket.priority;
  $('detail-category').textContent = ticket.category;
  $('detail-requester').textContent = ticket.requester;
  $('detail-description').textContent = ticket.description;
  statusForm.hidden = !user.agent;
  statusForm.elements.status.value = ticket.status;
  formError(statusForm);
  formError(replyForm);
  replyForm.reset();
  $('reply-list').replaceChildren();
  detailDialog.showModal();
  loadReplies(ticket.id);
}

function formatDate(timestamp) {
  return new Date(/Z$/.test(timestamp) ? timestamp : timestamp + 'Z').toLocaleString('pt-BR');
}

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();
}

function showAvatar(element, name, hasPhoto = false) {
  element.textContent = initials(name);
  if (hasPhoto) {
    const photo = document.createElement('img');
    photo.alt = '';
    element.append(photo);
    api('me/photo', { binary: true }).then((blob) => {
      if (!photo.isConnected) return;
      const url = URL.createObjectURL(blob);
      photo.addEventListener('load', () => URL.revokeObjectURL(url), { once: true });
      photo.addEventListener('error', () => {
        URL.revokeObjectURL(url);
        photo.remove();
      }, { once: true });
      photo.src = url;
    }).catch(() => photo.remove());
  }
}

function showAccount() {
  const name = user?.displayName || user?.email || '';
  $('account-name').textContent = name;
  showAvatar($('account-avatar'), name, user?.hasPhoto);
}

async function preparePhoto(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw new Error('Escolha uma imagem JPG, PNG ou WebP de até 8 MB.');

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Não foi possível abrir a imagem selecionada.');
  }

  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 256, 256);
    const side = Math.min(bitmap.width, bitmap.height);
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256);
    return canvas.toDataURL('image/jpeg', .86).split(',')[1];
  } finally {
    bitmap.close();
  }
}

async function loadReplies(ticketId) {
  const request = ++replyRequest;
  const state = $('reply-state');
  state.textContent = 'Carregando conversa…';
  try {
    const replies = await api('tickets/' + ticketId + '/replies');
    if (request !== replyRequest || !detailDialog.open) return;
    $('reply-list').replaceChildren(...replies.map((reply) => {
      const item = make('li', '', 'reply');
      const avatar = make('span', initials(reply.authorName), 'avatar');
      avatar.setAttribute('aria-hidden', 'true');
      const content = make('div', '', 'reply-content');
      const header = make('div', '', 'reply-heading');
      const role = make('span', reply.isAgent ? 'Atendente' : 'Cliente', 'reply-role');
      role.classList.toggle('reply-agent', reply.isAgent);
      header.append(make('strong', reply.mine ? reply.authorName + ' (você)' : reply.authorName),
        role, make('small', formatDate(reply.createdAt), 'hint'));
      content.append(header, make('p', reply.message));
      item.append(avatar, content);
      return item;
    }));
    state.textContent = replies.length ? '' : 'Ainda não há respostas neste chamado.';
    const ticket = tickets.find((entry) => entry.id === ticketId);
    if (ticket && ticket.replyCount !== replies.length) {
      ticket.replyCount = replies.length;
      renderTickets();
    }
  } catch (error) {
    if (request === replyRequest && detailDialog.open) state.textContent = error.message;
  }
}

async function submit(form, action, onError) {
  const button = form.querySelector('button:not([type="button"])');
  if (button.disabled) return;
  button.disabled = true;
  try {
    await action(Object.fromEntries(new FormData(form)));
  } catch (error) {
    onError(error.message);
  } finally {
    button.disabled = false;
  }
}

$('switch-access').addEventListener('click', () => {
  registering = !registering;
  showAccessMode();
  if (!pendingCategory) notice();
});
credentials.elements.profile.addEventListener('change', showAccessMode);
credentials.addEventListener('submit', (event) => {
  event.preventDefault();
  const creating = registering;
  submit(credentials, async (data) => {
    notice();
    $('switch-access').disabled = true;
    try {
      if (creating) {
        await api('register', { method: 'POST', data });
        registering = false;
        showAccessMode();
      }
      const login = await api(hostedApi ? 'login?mode=token' : 'login', {
        method: 'POST', data: { email: data.email, password: data.password }
      });
      if (hostedApi) saveToken(login.accessToken);
      user = await api('me');
      credentials.reset();
      showSession();
      await loadTickets();
      if (pendingCategory && user) {
        const category = pendingCategory;
        pendingCategory = '';
        openTicket(category);
      }
    } finally {
      $('switch-access').disabled = false;
    }
  }, notice);
});
$('logout').addEventListener('click', async () => {
  try {
    if (hostedApi) saveToken('');
    else await api('logout', { method: 'POST' });
  } catch (error) {
    if (error.status !== 401) return notice(error.message);
  }
  user = null;
  tickets = [];
  renderTickets();
  showSession();
  notice();
});
$('new-ticket').addEventListener('click', () => openTicket());
$('filter').addEventListener('change', renderTickets);
$('ticket-search').addEventListener('input', renderTickets);
$('board-mode').addEventListener('click', () => {
  supportView = 'board';
  renderTickets();
});
$('list-mode').addEventListener('click', () => {
  supportView = 'list';
  renderTickets();
});
document.querySelectorAll('dialog .close').forEach((button) => {
  button.addEventListener('click', () => button.closest('dialog').close());
});
ticketForm.addEventListener('submit', (event) => {
  event.preventDefault();
  submit(ticketForm, async (data) => {
    formError(ticketForm);
    const result = await api('tickets', { method: 'POST', data });
    ticketDialog.close();
    $('filter').value = '';
    notice('Chamado ' + ticketKey(result) + ' aberto.', true);
    await loadTickets();
  }, (message) => formError(ticketForm, message));
});
$('profile-button').addEventListener('click', () => {
  profileForm.reset();
  profileForm.elements.displayName.value = user.displayName ?? '';
  $('profile-email').textContent = user.email;
  $('remove-photo-field').hidden = !user.hasPhoto;
  showAvatar($('profile-avatar'), user.displayName || user.email, user.hasPhoto);
  formError(profileForm);
  profileDialog.showModal();
});
profileForm.elements.photo.addEventListener('change', () => {
  if (profileForm.elements.photo.files.length) profileForm.elements.removePhoto.checked = false;
});
profileForm.elements.removePhoto.addEventListener('change', () => {
  if (profileForm.elements.removePhoto.checked) profileForm.elements.photo.value = '';
});
profileForm.addEventListener('submit', (event) => {
  event.preventDefault();
  submit(profileForm, async (data) => {
    formError(profileForm);
    const photo = data.photo?.size ? await preparePhoto(data.photo) : null;
    const removePhoto = data.removePhoto === 'on';
    await api('me/profile', { method: 'PUT', data: { displayName: data.displayName, photo, removePhoto } });
    user.displayName = data.displayName.trim();
    user.hasPhoto = !removePhoto && (!!photo || user.hasPhoto);
    showAccount();
    profileDialog.close();
    notice('Perfil atualizado.', true);
    await loadTickets();
  }, (message) => formError(profileForm, message));
});
$('refresh-replies').addEventListener('click', () => loadReplies(activeTicket.id));
detailDialog.addEventListener('close', () => { replyRequest++; });
replyForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const id = activeTicket.id;
  submit(replyForm, async (data) => {
    formError(replyForm);
    await api('tickets/' + id + '/replies', { method: 'POST', data });
    if (activeTicket.id === id && detailDialog.open) {
      replyForm.reset();
      await loadReplies(id);
    }
  }, (message) => {
    if (activeTicket.id === id && detailDialog.open) formError(replyForm, message);
  });
});
statusForm.addEventListener('submit', (event) => {
  event.preventDefault();
  submit(statusForm, async (data) => {
    formError(statusForm);
    await api('tickets/' + activeTicket.id + '/status', { method: 'PATCH', data });
    detailDialog.close();
    notice('Status atualizado.', true);
    await loadTickets();
  }, (message) => formError(statusForm, message));
});

function addMessage(text, fromUser = false) {
  const message = make('p', text, 'message' + (fromUser ? ' user' : ''));
  message.setAttribute('aria-label', fromUser ? 'Você' : 'Gabi');
  $('messages').append(message);
  message.scrollIntoView({ block: 'nearest' });
}

function toggleChat(open, focus = true) {
  $('chat').hidden = !open;
  $('chat-toggle').setAttribute('aria-expanded', String(open));
  if (open) {
    if (!$('messages').children.length) addMessage('Oi! Sou a Gabi. Como posso ajudar com seu suporte de TI?');
    if (focus) chatForm.elements.message.focus();
  } else if (focus) {
    $('chat-toggle').focus();
  }
}

async function sendChat(message) {
  if (!message.trim()) return;
  const controls = $('chat').querySelectorAll('form button, .suggestions button');
  if (Array.from(controls).some((button) => button.disabled)) return;
  controls.forEach((button) => { button.disabled = true; });
  addMessage(message, true);
  try {
    const result = await api('chat', { method: 'POST', data: { message } });
    const agent = user?.agent;
    addMessage(agent && result.action === 'open'
      ? 'A abertura de chamados está disponível no perfil Cliente. Você pode acompanhar a fila na área de atendimento.'
      : result.reply);
    if (result.action) {
      const opening = result.action === 'open' && !agent;
      const button = make('button', opening ? 'Novo chamado' : agent ? 'Ver fila' : 'Ver chamados', 'quiet');
      button.addEventListener('click', () => {
        toggleChat(false, true);
        if (opening) openTicket(result.category);
        else if (user) $('ticket-heading').focus();
        else {
          notice('Entre na sua conta para acompanhar seus chamados.');
          credentials.elements.email.focus();
        }
      });
      $('messages').append(button);
      button.scrollIntoView({ block: 'nearest' });
    }
  } catch (error) {
    addMessage(error.message);
  } finally {
    controls.forEach((button) => { button.disabled = false; });
  }
}

$('chat-toggle').addEventListener('click', () => toggleChat($('chat').hidden));
$('chat-close').addEventListener('click', () => toggleChat(false));
$('chat').addEventListener('keydown', (event) => {
  if (event.key === 'Escape') toggleChat(false);
});
$('chat').querySelectorAll('.suggestions button').forEach((button) => {
  button.addEventListener('click', () => sendChat(button.textContent));
});
chatForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const field = chatForm.elements.message;
  if (!chatForm.querySelector('button').disabled) {
    sendChat(field.value);
    field.value = '';
  }
});

(async () => {
  try {
    if (!hostedApi || token) user = await api('me');
  } catch (error) {
    if (error.status === 401 && hostedApi) saveToken('');
    if (error.status !== 401) notice(error.message);
  }
  showSession();
  if (user) await loadTickets();
})();

