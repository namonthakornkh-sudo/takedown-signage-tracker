const DB_NAME = 'signageTakedownDB';
const STORE_NAME = 'signs';
const DB_VERSION = 1;

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function withStore(mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const store = tx.objectStore(STORE_NAME);
    const result = fn(store);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
  });
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllSigns() {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  return reqToPromise(store.getAll());
}

async function putSign(sign) {
  await withStore('readwrite', (store) => store.put(sign));
}

async function deleteSignDB(id) {
  await withStore('readwrite', (store) => store.delete(id));
}

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ---- App state ----
const state = {
  signs: [],
  filter: 'all',
  search: '',
};

const objectUrlCache = new Map();

function getPhotoUrl(sign) {
  if (!sign.photoBlob) return null;
  if (!objectUrlCache.has(sign.id)) {
    objectUrlCache.set(sign.id, URL.createObjectURL(sign.photoBlob));
  }
  return objectUrlCache.get(sign.id);
}

function invalidatePhotoUrl(id) {
  if (objectUrlCache.has(id)) {
    URL.revokeObjectURL(objectUrlCache.get(id));
    objectUrlCache.delete(id);
  }
}

const el = (id) => document.getElementById(id);

async function fetchSigns() {
  state.signs = await getAllSigns();
  render();
}

function statusBadge(status) {
  const map = {
    'รอถอดป้าย': 'badge-pending',
    'รออัปโหลดรูป': 'badge-waiting',
    'เสร็จสมบูรณ์': 'badge-done',
  };
  return `<span class="badge ${map[status] || 'badge-pending'}">${status}</span>`;
}

function matchesFilter(sign) {
  if (state.filter === 'pending') return !sign.photoBlob;
  if (state.filter === 'done') return !!sign.photoBlob;
  return true;
}

function matchesSearch(sign) {
  if (!state.search) return true;
  const q = state.search.toLowerCase();
  return [sign.code, sign.location, sign.responsible]
    .some((v) => (v || '').toLowerCase().includes(q));
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function render() {
  const filtered = state.signs.filter((s) => matchesFilter(s) && matchesSearch(s));
  const tbody = el('signsBody');
  tbody.innerHTML = '';

  el('countAll').textContent = state.signs.length;
  el('countPending').textContent = state.signs.filter((s) => !s.photoBlob).length;
  el('countDone').textContent = state.signs.filter((s) => !!s.photoBlob).length;

  el('emptyState').hidden = filtered.length !== 0;

  filtered
    .slice()
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''))
    .forEach((sign) => {
      const tr = document.createElement('tr');
      const photoUrl = getPhotoUrl(sign);

      const photoCell = photoUrl
        ? `<img src="${photoUrl}" class="thumb" data-view="${sign.id}" alt="รูปยืนยัน" />`
        : `<div class="thumb-placeholder">—</div>`;

      tr.innerHTML = `
        <td>${photoCell}</td>
        <td>${escapeHtml(sign.code)}</td>
        <td>${escapeHtml(sign.location)}</td>
        <td>${sign.dueDate || '-'}</td>
        <td>${escapeHtml(sign.responsible) || '-'}</td>
        <td>${statusBadge(sign.status)}</td>
        <td class="actions-cell">
          <button class="btn btn-small btn-primary" data-action="photo" data-id="${sign.id}">
            ${sign.photoBlob ? 'เปลี่ยนรูป' : 'อัปโหลดรูป'}
          </button>
          <button class="btn btn-small btn-secondary" data-action="edit" data-id="${sign.id}">แก้ไข</button>
          <button class="btn btn-small btn-danger" data-action="delete" data-id="${sign.id}">ลบ</button>
        </td>
      `;
      tbody.appendChild(tr);
    });
}

// ---- Add/Edit modal ----
function openSignModal(sign) {
  el('modalTitle').textContent = sign ? 'แก้ไขป้าย' : 'เพิ่มป้ายใหม่';
  el('signId').value = sign ? sign.id : '';
  el('fCode').value = sign ? sign.code : '';
  el('fLocation').value = sign ? sign.location : '';
  el('fDueDate').value = sign ? sign.dueDate : '';
  el('fResponsible').value = sign ? sign.responsible : '';
  el('fStatus').value = sign ? sign.status : 'รอถอดป้าย';
  el('fNote').value = sign ? sign.note : '';
  el('signModal').hidden = false;
}

function closeSignModal() {
  el('signModal').hidden = true;
}

el('btnAdd').addEventListener('click', () => openSignModal(null));
el('btnCancel').addEventListener('click', closeSignModal);

el('signForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = el('signId').value;
  const code = el('fCode').value.trim();
  const location = el('fLocation').value.trim();
  if (!code || !location) {
    alert('กรุณากรอกชื่อ/รหัสป้าย และสถานที่');
    return;
  }

  const now = new Date().toISOString();
  let sign;
  if (id) {
    sign = state.signs.find((s) => s.id === id);
  } else {
    sign = { id: uuid(), photoBlob: null, createdAt: now };
  }

  sign.code = code;
  sign.location = location;
  sign.dueDate = el('fDueDate').value;
  sign.responsible = el('fResponsible').value.trim();
  sign.status = el('fStatus').value;
  sign.note = el('fNote').value.trim();
  sign.updatedAt = now;

  await putSign(sign);
  closeSignModal();
  fetchSigns();
});

// ---- Photo upload modal ----
let selectedPhotoFile = null;

function openPhotoModal(id) {
  el('photoSignId').value = id;
  el('photoInput').value = '';
  el('photoPreviewWrap').hidden = true;
  selectedPhotoFile = null;
  el('photoModal').hidden = false;
}

function closePhotoModal() {
  el('photoModal').hidden = true;
}

el('btnPhotoCancel').addEventListener('click', closePhotoModal);

el('photoInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  selectedPhotoFile = file;
  const reader = new FileReader();
  reader.onload = (ev) => {
    el('photoPreview').src = ev.target.result;
    el('photoPreviewWrap').hidden = false;
  };
  reader.readAsDataURL(file);
});

el('btnPhotoUpload').addEventListener('click', async () => {
  const id = el('photoSignId').value;
  if (!selectedPhotoFile) {
    alert('กรุณาเลือกไฟล์รูปภาพ');
    return;
  }
  const sign = state.signs.find((s) => s.id === id);
  invalidatePhotoUrl(id);
  sign.photoBlob = selectedPhotoFile;
  sign.status = 'เสร็จสมบูรณ์';
  sign.updatedAt = new Date().toISOString();

  await putSign(sign);
  closePhotoModal();
  fetchSigns();
});

// ---- View photo modal ----
function openViewPhoto(url) {
  el('viewPhotoImg').src = url;
  el('viewPhotoModal').hidden = false;
}
el('btnClosePhotoView').addEventListener('click', () => {
  el('viewPhotoModal').hidden = true;
});

// ---- Table actions (delegated) ----
el('signsBody').addEventListener('click', async (e) => {
  const target = e.target.closest('[data-action]');
  if (target) {
    const { action, id } = target.dataset;
    const sign = state.signs.find((s) => s.id === id);
    if (action === 'edit') openSignModal(sign);
    if (action === 'photo') openPhotoModal(id);
    if (action === 'delete') {
      if (confirm(`ต้องการลบป้าย "${sign.code}" ใช่หรือไม่?`)) {
        invalidatePhotoUrl(id);
        await deleteSignDB(id);
        fetchSigns();
      }
    }
    return;
  }
  const thumb = e.target.closest('[data-view]');
  if (thumb) openViewPhoto(getPhotoUrl(state.signs.find((s) => s.id === thumb.dataset.view)));
});

// ---- Tabs & search ----
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    state.filter = tab.dataset.filter;
    render();
  });
});

el('searchInput').addEventListener('input', (e) => {
  state.search = e.target.value;
  render();
});

fetchSigns();
