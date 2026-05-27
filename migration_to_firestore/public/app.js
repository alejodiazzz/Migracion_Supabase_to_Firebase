// State Management
let currentTab = 'dashboard';
let currentFilter = 'all';
let stats = {};
let entitiesData = [];
let migrationInterval = null;

// DOM Elements
const sidebarItems = document.querySelectorAll('.menu-item');
const panes = document.querySelectorAll('.tab-pane');
const pageTitle = document.getElementById('page-title');
const pageSubtitle = document.getElementById('page-subtitle');
const headerActions = document.querySelector('.header-actions');
const tableHeaders = document.getElementById('table-headers');
const tableBody = document.getElementById('table-body');
const tableLoader = document.getElementById('table-loader');
const tableNoData = document.getElementById('table-no-data');

// Initialize App
document.addEventListener('DOMContentLoaded', () => {
  setupNavigation();
  setupEventListeners();
  loadStats();
  startMigrationPolling();
});

// Sidebar Navigation
function setupNavigation() {
  sidebarItems.forEach(item => {
    item.addEventListener('click', () => {
      sidebarItems.forEach(i => i.classList.remove('active'));
      item.classList.add('active');
      
      const tab = item.getAttribute('data-tab');
      switchTab(tab);
    });
  });
}

function switchTab(tab) {
  currentTab = tab;
  currentFilter = 'all'; // Reset filter
  
  // Update Active Pane
  panes.forEach(pane => pane.classList.remove('active'));
  
  if (tab === 'dashboard') {
    document.getElementById('pane-dashboard').classList.add('active');
    pageTitle.textContent = 'Dashboard General';
    pageSubtitle.textContent = 'Monitoreo y administración de datos para la migración';
    headerActions.style.display = 'block';
    loadStats();
  } else {
    document.getElementById('pane-entity').classList.add('active');
    headerActions.style.display = 'none';
    
    // Update active filter button in Toolbar
    const filterButtons = document.querySelectorAll('.filter-btn');
    filterButtons.forEach(btn => btn.classList.remove('active'));
    document.querySelector('.filter-btn[data-filter="all"]').classList.add('active');
    
    if (tab === 'speakers') {
      pageTitle.textContent = 'Conferencistas';
      pageSubtitle.textContent = 'Administrar expositores y su sincronización';
    } else if (tab === 'events') {
      pageTitle.textContent = 'Eventos';
      pageSubtitle.textContent = 'Administrar eventos, agendas, tickets y promociones';
    } else if (tab === 'assistants') {
      pageTitle.textContent = 'Asistentes';
      pageSubtitle.textContent = 'Administrar perfiles de asistentes y compras';
    }
    
    loadEntityData();
  }
}

// Event Listeners Setup
function setupEventListeners() {
  // Toolbar Filter buttons
  const filterButtons = document.querySelectorAll('.filter-btn');
  filterButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      filterButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.getAttribute('data-filter');
      renderTable();
    });
  });

  // Create Entity Button
  document.getElementById('btn-create-entity').addEventListener('click', () => {
    openCreateModal();
  });

  // Main Dashboard Buttons
  document.getElementById('btn-sync-all').addEventListener('click', triggerFullMigration);
  document.getElementById('btn-run-full-migration').addEventListener('click', triggerFullMigration);
  document.getElementById('btn-reset-checkpoint').addEventListener('click', resetCheckpoints);

  // Forms submissions
  document.getElementById('form-speaker').addEventListener('submit', (e) => handleFormSubmit(e, 'speakers', 'modal-speaker'));
  document.getElementById('form-event').addEventListener('submit', (e) => handleFormSubmit(e, 'events', 'modal-event'));
  document.getElementById('form-assistant').addEventListener('submit', (e) => handleFormSubmit(e, 'assistants', 'modal-assistant'));

  // Database selectors visibility toggle for custom ID
  ['speaker-db', 'event-db', 'assistant-db'].forEach(selectorId => {
    const selectEl = document.getElementById(selectorId);
    if (selectEl) {
      selectEl.addEventListener('change', () => {
        const entityPrefix = selectorId.split('-')[0];
        const idRow = document.getElementById(`${entityPrefix}-id-row`);
        if (selectEl.value === 'firebase') {
          idRow.style.display = 'flex';
        } else {
          idRow.style.display = 'none';
        }
      });
    }
  });
}

// ----------------------------------------------------
// API Calls & Data Loading
// ----------------------------------------------------

async function loadStats() {
  try {
    const res = await fetch('/api/stats');
    const data = await res.json();
    
    if (!res.ok) {
      showToast(data.error || 'Error al conectar con la API de estadísticas', 'error');
      updateConnectionStatus('pg-status', false);
      updateConnectionStatus('fb-status', false);
      return;
    }

    stats = data;

    // Update Connection Indicators based on actual errors reported
    updateConnectionStatus('pg-status', !data.supabaseError);
    updateConnectionStatus('fb-status', !data.firebaseError);

    // Show banner if Firebase is down
    let fbBanner = document.getElementById('fb-error-banner');
    if (data.firebaseError) {
      if (!fbBanner) {
        fbBanner = document.createElement('div');
        fbBanner.id = 'fb-error-banner';
        fbBanner.style.cssText = 'background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.4);border-radius:8px;padding:10px 16px;margin-bottom:16px;color:#fca5a5;font-size:0.88rem;display:flex;align-items:center;gap:8px;';
        const pane = document.getElementById('pane-dashboard');
        pane.insertBefore(fbBanner, pane.firstChild);
      }
      fbBanner.innerHTML = `🔴 <strong>Firebase no disponible:</strong> ${data.firebaseError.split(':')[0]}. Los conteos de Firebase muestran 0. Renueva tu <code>firebase-service.json</code>.`;
      fbBanner.style.display = 'flex';
    } else if (fbBanner) {
      fbBanner.style.display = 'none';
    }

    // Update Counts & Progress Bars
    updateStatCard('speakers', data.supabase.speakers, data.firebase.speakers);
    updateStatCard('events', data.supabase.events, data.firebase.events);
    updateStatCard('assistants', data.supabase.assistants, data.firebase.assistants);
    updateStatCard('promos', data.supabase.promotions, data.firebase.promotions);

    // Update Checkpoint Card
    document.getElementById('cp-current-job').textContent = data.checkpoint.currentJob || 'Ninguno (En espera)';
    document.getElementById('cp-last-id').textContent = data.checkpoint.lastProcessedId !== null ? data.checkpoint.lastProcessedId : 'N/A';
    document.getElementById('cp-failed-users').textContent = data.checkpoint.failedUsers.length;
    document.getElementById('cp-failed-files').textContent = data.checkpoint.failedStorageFiles.length;

    // Render Completed Jobs Badges
    const cpCompletedList = document.getElementById('cp-completed-jobs');
    cpCompletedList.innerHTML = '';
    if (data.checkpoint.completedJobs.length === 0) {
      cpCompletedList.innerHTML = '<span class="badge badge-empty">Ninguno</span>';
    } else {
      data.checkpoint.completedJobs.forEach(job => {
        const span = document.createElement('span');
        span.className = 'badge';
        span.textContent = job;
        cpCompletedList.appendChild(span);
      });
    }

    // Update Migration Status Panel
    const statusBadge = document.getElementById('migration-status-badge');
    const runFullBtn = document.getElementById('btn-run-full-migration');
    const headerSyncBtn = document.getElementById('btn-sync-all');
    const loader = document.getElementById('migration-loader');
    const timerContainer = document.getElementById('migration-timer-container');
    const timerVal = document.getElementById('migration-timer');

    statusBadge.className = `status-badge ${data.migration.status}`;
    
    if (data.migration.status === 'idle') statusBadge.textContent = 'Inactivo';
    else if (data.migration.status === 'running') statusBadge.textContent = 'Ejecutando';
    else if (data.migration.status === 'success') statusBadge.textContent = 'Completado';
    else if (data.migration.status === 'failed') statusBadge.textContent = 'Fallido';

    if (data.migration.running) {
      runFullBtn.disabled = true;
      headerSyncBtn.disabled = true;
      loader.style.display = 'flex';
      timerContainer.style.display = 'block';
      timerVal.textContent = `${data.migration.elapsedTime}s`;
    } else {
      runFullBtn.disabled = false;
      headerSyncBtn.disabled = false;
      loader.style.display = 'none';
      if (data.migration.elapsedTime > 0) {
        timerContainer.style.display = 'block';
        timerVal.textContent = `${data.migration.elapsedTime}s (Última duración)`;
      } else {
        timerContainer.style.display = 'none';
      }
    }
  } catch (error) {
    showToast('Error al conectar con la API de estadísticas', 'error');
    updateConnectionStatus('pg-status', false);
    updateConnectionStatus('fb-status', false);
  }
}

async function loadEntityData() {
  tableLoader.style.display = 'flex';
  tableBody.innerHTML = '';
  tableNoData.style.display = 'none';

  try {
    const res = await fetch(`/api/${currentTab}`);
    const data = await res.json();
    
    if (!res.ok) {
      showToast(data.error || `Error al cargar datos de ${currentTab}`, 'error');
      entitiesData = [];
      tableNoData.style.display = 'block';
    } else {
      entitiesData = data;
      renderTable();
    }
  } catch (error) {
    showToast(`Error al cargar datos de ${currentTab}`, 'error');
    entitiesData = [];
    tableNoData.style.display = 'block';
  } finally {
    tableLoader.style.display = 'none';
  }
}

// ----------------------------------------------------
// UI Rendering
// ----------------------------------------------------

function updateConnectionStatus(elementId, isOnline) {
  const el = document.getElementById(elementId);
  if (el) {
    el.className = `status-indicator ${isOnline ? 'online' : 'offline'}`;
  }
}

function updateStatCard(entityPrefix, pgVal, fbVal) {
  document.getElementById(`stat-${entityPrefix}-pg`).textContent = pgVal;
  document.getElementById(`stat-${entityPrefix}-fb`).textContent = fbVal;

  const progressEl = document.getElementById(`progress-${entityPrefix}`);
  if (progressEl) {
    let pct = 0;
    if (pgVal > 0) {
      pct = Math.min(100, Math.round((fbVal / pgVal) * 100));
    } else if (fbVal > 0) {
      pct = 100;
    }
    progressEl.style.width = `${pct}%`;
  }
}

function renderTable() {
  tableBody.innerHTML = '';
  
  // 1. Filter Data
  let filtered = [...entitiesData];
  if (currentFilter === 'unmigrated') {
    filtered = entitiesData.filter(item => item.syncStatus === 'Solo en Supabase' || item.syncStatus === 'Firebase no disponible');
  } else if (currentFilter === 'synced') {
    filtered = entitiesData.filter(item => item.syncStatus === 'Sincronizado');
  } else if (currentFilter === 'firebase-only') {
    filtered = entitiesData.filter(item => item.syncStatus === 'Solo en Firebase');
  }

  if (filtered.length === 0) {
    tableNoData.style.display = 'block';
    return;
  }
  tableNoData.style.display = 'none';

  // 2. Set headers based on active tab
  const headersRow = document.getElementById('table-headers');
  headersRow.innerHTML = '';

  const thId = document.createElement('th');
  thId.textContent = 'ID';
  headersRow.appendChild(thId);

  if (currentTab === 'speakers') {
    headersRow.innerHTML += `
      <th>Nombre</th>
      <th>Email</th>
      <th>Especialidad</th>
      <th>Empresa</th>
      <th>Estado</th>
      <th>Acciones</th>
    `;
  } else if (currentTab === 'events') {
    headersRow.innerHTML += `
      <th>Nombre Evento</th>
      <th>Fecha Inicio</th>
      <th>Estado</th>
      <th>Capacidad</th>
      <th>Precio Base</th>
      <th>Sincronización</th>
      <th>Acciones</th>
    `;
  } else if (currentTab === 'assistants') {
    headersRow.innerHTML += `
      <th>Nombre Completo</th>
      <th>Email</th>
      <th>Teléfono</th>
      <th>Empresa / Cargo</th>
      <th>Estado</th>
      <th>Acciones</th>
    `;
  }

  // 3. Render rows
  filtered.forEach(item => {
    const tr = document.createElement('tr');

    // ID Cell
    const tdId = document.createElement('td');
    tdId.className = 'entity-id';
    tdId.textContent = item.id;
    tr.appendChild(tdId);

    // Dynamic Columns
    if (currentTab === 'speakers') {
      tr.innerHTML += `
        <td><strong>${item.nombre}</strong></td>
        <td>${item.email}</td>
        <td>${item.especialidad || '<span class="text-muted">-</span>'}</td>
        <td>${item.empresa || '<span class="text-muted">-</span>'}</td>
      `;
    } else if (currentTab === 'events') {
      const dateStr = item.fecha_inicio ? new Date(item.fecha_inicio).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-';
      const priceStr = item.precio_base !== undefined ? `${Number(item.precio_base).toLocaleString()} ${item.moneda || 'COP'}` : '-';
      tr.innerHTML += `
        <td><strong>${item.nombre}</strong></td>
        <td>${dateStr}</td>
        <td><span class="badge">${item.estado || 'borrador'}</span></td>
        <td>${item.capacidad || 0}</td>
        <td>${priceStr}</td>
      `;
    } else if (currentTab === 'assistants') {
      tr.innerHTML += `
        <td><strong>${item.nombre}</strong></td>
        <td>${item.email}</td>
        <td>${item.telefono || '<span class="text-muted">-</span>'}</td>
        <td>
          <div class="company-job">
            <span>${item.empresa || '-'}</span>
            <small style="display:block;color:var(--text-muted);font-size:0.8em;">${item.cargo || '-'}</small>
          </div>
        </td>
      `;
    }

    // Sync Status badge
    const tdSync = document.createElement('td');
    const badgeClass = item.syncStatus.toLowerCase().replace(/\s+/g, '-');
    tdSync.innerHTML = `<span class="sync-badge ${badgeClass}">${getSyncIcon(item.syncStatus)} ${item.syncStatus}</span>`;
    tr.appendChild(tdSync);

    // Actions Cell
    const tdActions = document.createElement('td');
    tdActions.className = 'actions-cell';
    
    // Add "Migrate" button if only in Supabase
    if (item.syncStatus === 'Solo en Supabase') {
      const btnMigrate = document.createElement('button');
      btnMigrate.className = 'btn btn-primary btn-icon';
      btnMigrate.title = 'Migrar a Firebase';
      btnMigrate.innerHTML = '⚡';
      btnMigrate.addEventListener('click', () => migrateItem(item.id));
      tdActions.appendChild(btnMigrate);
    }

    // Edit button
    const btnEdit = document.createElement('button');
    btnEdit.className = 'btn btn-secondary btn-icon';
    btnEdit.title = 'Editar registro';
    btnEdit.innerHTML = '✏️';
    btnEdit.addEventListener('click', () => openEditModal(item));
    tdActions.appendChild(btnEdit);

    // Delete button
    const btnDelete = document.createElement('button');
    btnDelete.className = 'btn btn-danger btn-icon';
    btnDelete.title = 'Eliminar';
    btnDelete.innerHTML = '🗑️';
    btnDelete.addEventListener('click', () => deleteItem(item));
    tdActions.appendChild(btnDelete);

    tr.appendChild(tdActions);
    tableBody.appendChild(tr);
  });
}

function getSyncIcon(status) {
  if (status === 'Sincronizado') return '🟢';
  if (status === 'Solo en Supabase') return '🟡';
  if (status === 'Firebase no disponible') return '🔴';
  return '🔵';
}

// ----------------------------------------------------
// CRUD Actions
// ----------------------------------------------------

async function migrateItem(id) {
  showToast(`Iniciando migración individual del registro #${id}...`, 'info');
  try {
    const res = await fetch(`/api/${currentTab}/migrate/${id}`, { method: 'POST' });
    const data = await res.json();
    if (res.ok) {
      showToast(data.message || 'Registro migrado con éxito.', 'success');
      loadEntityData();
    } else {
      showToast(data.error || 'Error al migrar el registro.', 'error');
    }
  } catch (error) {
    showToast('Fallo la conexión con el servidor', 'error');
  }
}

async function deleteItem(item) {
  let dbOption = '';
  if (item.syncStatus === 'Sincronizado') {
    const confirmDelete = confirm(`El registro #${item.id} está sincronizado.\n\n¿Deseas eliminarlo de AMBAS bases de datos?\n\n- Haz clic en [Aceptar] para eliminarlo en Supabase Y Firebase.\n- Haz clic en [Cancelar] para cancelar la acción.`);
    if (!confirmDelete) return;
    dbOption = 'both';
  } else if (item.syncStatus === 'Solo en Supabase') {
    if (!confirm(`¿Deseas eliminar el registro #${item.id} de Supabase?`)) return;
    dbOption = 'supabase';
  } else {
    if (!confirm(`¿Deseas eliminar el documento #${item.id} de Firebase?`)) return;
    dbOption = 'firebase';
  }

  showToast('Eliminando registro...', 'info');

  try {
    let success = true;
    if (dbOption === 'supabase' || dbOption === 'both') {
      const res = await fetch(`/api/${currentTab}/supabase/${item.id}`, { method: 'DELETE' });
      if (!res.ok) success = false;
    }
    if (dbOption === 'firebase' || dbOption === 'both') {
      const res = await fetch(`/api/${currentTab}/firebase/${item.id}`, { method: 'DELETE' });
      if (!res.ok) success = false;
    }

    if (success) {
      showToast('Registro eliminado con éxito.', 'success');
      loadEntityData();
    } else {
      showToast('Error al eliminar en alguna de las bases de datos.', 'error');
    }
  } catch (error) {
    showToast('Fallo en la conexión del servidor', 'error');
  }
}

function openCreateModal() {
  const modalId = `modal-${currentTab.slice(0, -1)}`;
  const formId = `form-${currentTab.slice(0, -1)}`;
  
  document.getElementById(formId).reset();
  document.getElementById(`${currentTab.slice(0, -1)}-form-id`).value = '';
  
  // Database destination enabled for selection on creation
  const dbSelect = document.getElementById(`${currentTab.slice(0, -1)}-db`);
  dbSelect.disabled = false;
  dbSelect.value = 'supabase';

  // Toggle custom ID row
  const idRow = document.getElementById(`${currentTab.slice(0, -1)}-id-row`);
  if (idRow) idRow.style.display = 'none';

  document.getElementById(`${modalId}-title`).textContent = `Crear Nuevo ${currentTab === 'speakers' ? 'Conferencista' : currentTab === 'events' ? 'Evento' : 'Asistente'}`;
  openModal(modalId);
}

function openEditModal(item) {
  const entityPrefix = currentTab.slice(0, -1);
  const modalId = `modal-${entityPrefix}`;
  const formId = `form-${entityPrefix}`;
  
  document.getElementById(formId).reset();
  document.getElementById(`${entityPrefix}-form-id`).value = item.id;

  // Set default form DB target based on where the data actually lies
  const dbSelect = document.getElementById(`${entityPrefix}-db`);
  dbSelect.value = item.inSupabase ? 'supabase' : 'firebase';
  // Lock database target on edit
  dbSelect.disabled = true;

  const idRow = document.getElementById(`${entityPrefix}-id-row`);
  if (idRow) idRow.style.display = 'none';

  document.getElementById(`${modalId}-title`).textContent = `Editar ${currentTab === 'speakers' ? 'Conferencista' : currentTab === 'events' ? 'Evento' : 'Asistente'} #${item.id}`;

  const data = item.supabaseData || item.firebaseData;

  // Populate specific fields
  if (currentTab === 'speakers') {
    document.getElementById('speaker-nombre').value = data.nombre || '';
    document.getElementById('speaker-email').value = data.email || '';
    document.getElementById('speaker-especialidad').value = data.especialidad || '';
    document.getElementById('speaker-empresa').value = data.empresa || '';
    document.getElementById('speaker-biografia').value = data.biografia || '';
    document.getElementById('speaker-redes').value = typeof data.redes_sociales === 'object' ? JSON.stringify(data.redes_sociales) : data.redes_sociales || '{}';
  } else if (currentTab === 'events') {
    document.getElementById('event-nombre').value = data.nombre || '';
    document.getElementById('event-descripcion').value = data.descripcion || '';
    
    // Format timestamp dates
    if (data.fecha_inicio) {
      document.getElementById('event-fecha-inicio').value = new Date(data.fecha_inicio).toISOString().slice(0, 16);
    }
    if (data.fecha_fin) {
      document.getElementById('event-fecha-fin').value = new Date(data.fecha_fin).toISOString().slice(0, 16);
    }
    
    document.getElementById('event-estado').value = data.estado || 'borrador';
    document.getElementById('event-capacidad').value = data.capacidad || 100;
    document.getElementById('event-precio').value = data.precio_base || 0;
    document.getElementById('event-moneda').value = data.moneda || 'COP';
    document.getElementById('event-categoria').value = data.categoria || '';
    document.getElementById('event-imagen').value = data.imagen_url || '';
  } else if (currentTab === 'assistants') {
    document.getElementById('assistant-nombre').value = data.nombre || '';
    document.getElementById('assistant-email').value = data.email || '';
    document.getElementById('assistant-telefono').value = data.telefono || '';
    document.getElementById('assistant-empresa').value = data.empresa || '';
    document.getElementById('assistant-cargo').value = data.cargo || '';
    document.getElementById('assistant-intereses').value = data.intereses || '';
    document.getElementById('assistant-alimentos').value = data.preferencias_alimenticias || '';
    document.getElementById('assistant-newsletter').checked = !!data.newsletter;
  }

  openModal(modalId);
}

async function handleFormSubmit(e, tabName, modalId) {
  e.preventDefault();
  const entityPrefix = tabName.slice(0, -1);
  const id = document.getElementById(`${entityPrefix}-form-id`).value;
  const dbSelect = document.getElementById(`${entityPrefix}-db`);
  const targetDb = dbSelect.value;

  const bodyData = {};

  // Read fields
  if (tabName === 'speakers') {
    bodyData.nombre = document.getElementById('speaker-nombre').value;
    bodyData.email = document.getElementById('speaker-email').value;
    bodyData.especialidad = document.getElementById('speaker-especialidad').value;
    bodyData.empresa = document.getElementById('speaker-empresa').value;
    bodyData.biografia = document.getElementById('speaker-biografia').value;
    try {
      bodyData.redes_sociales = JSON.parse(document.getElementById('speaker-redes').value);
    } catch {
      bodyData.redes_sociales = {};
    }
    if (!id && targetDb === 'firebase') {
      const customId = document.getElementById('speaker-custom-id').value;
      if (customId) bodyData.id = Number(customId);
    }
  } else if (tabName === 'events') {
    bodyData.nombre = document.getElementById('event-nombre').value;
    bodyData.descripcion = document.getElementById('event-descripcion').value;
    bodyData.fecha_inicio = document.getElementById('event-fecha-inicio').value;
    bodyData.fecha_fin = document.getElementById('event-fecha-fin').value;
    bodyData.estado = document.getElementById('event-estado').value;
    bodyData.capacidad = Number(document.getElementById('event-capacidad').value);
    bodyData.precio_base = Number(document.getElementById('event-precio').value);
    bodyData.moneda = document.getElementById('event-moneda').value;
    bodyData.categoria = document.getElementById('event-categoria').value;
    bodyData.imagen_url = document.getElementById('event-imagen').value;
    if (!id && targetDb === 'firebase') {
      const customId = document.getElementById('event-custom-id').value;
      if (customId) bodyData.id = Number(customId);
    }
  } else if (tabName === 'assistants') {
    bodyData.nombre = document.getElementById('assistant-nombre').value;
    bodyData.email = document.getElementById('assistant-email').value;
    bodyData.telefono = document.getElementById('assistant-telefono').value;
    bodyData.empresa = document.getElementById('assistant-empresa').value;
    bodyData.cargo = document.getElementById('assistant-cargo').value;
    bodyData.intereses = document.getElementById('assistant-intereses').value;
    bodyData.preferencias_alimenticias = document.getElementById('assistant-alimentos').value;
    bodyData.newsletter = document.getElementById('assistant-newsletter').checked;
    if (!id && targetDb === 'firebase') {
      const customId = document.getElementById('assistant-custom-id').value;
      if (customId) bodyData.id = Number(customId);
    }
  }

  const url = id 
    ? `/api/${tabName}/${targetDb}/${id}`
    : `/api/${tabName}/${targetDb}`;
  
  const method = id ? 'PUT' : 'POST';

  showToast('Guardando registro...', 'info');

  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyData)
    });
    
    if (res.ok) {
      showToast('Registro guardado exitosamente.', 'success');
      closeModal(modalId);
      loadEntityData();
    } else {
      const errData = await res.json();
      showToast(errData.error || 'Error al guardar el registro.', 'error');
    }
  } catch (error) {
    showToast('Fallo en la comunicación con el servidor', 'error');
  }
}

// ----------------------------------------------------
// Full Migration Controls
// ----------------------------------------------------

async function triggerFullMigration() {
  const confirmRun = confirm('¿Deseas iniciar la MIGRACIÓN COMPLETA?\n\nEsto ejecutará de manera secuencial en segundo plano:\n1. Migración de Autenticación (con Bcrypt hashes)\n2. Migración de Base de datos (Denormalizada en lotes)\n3. Migración de Storage (con MD5 hashes)\n\nEl panel se actualizará periódicamente.');
  if (!confirmRun) return;

  try {
    const res = await fetch('/api/migration/run-full', { method: 'POST' });
    const data = await res.json();
    if (res.ok) {
      showToast('Migración completa iniciada en segundo plano.', 'success');
      loadStats();
    } else {
      showToast(data.error || 'Error al iniciar la migración.', 'error');
    }
  } catch (error) {
    showToast('Fallo al conectar con el servidor', 'error');
  }
}

async function resetCheckpoints() {
  const confirmReset = confirm('¿Estás seguro de RESETEAR los checkpoints de migración?\n\nEsto borrará el archivo "migration_checkpoint.json" de forma permanente, forzando a que la próxima migración completa comience desde cero y no se reanude.');
  if (!confirmReset) return;

  try {
    const res = await fetch('/api/migration/reset-checkpoint', { method: 'POST' });
    const data = await res.json();
    if (res.ok) {
      showToast('Estado de checkpoints reseteado.', 'success');
      loadStats();
    } else {
      showToast(data.error || 'Error al resetear checkpoints.', 'error');
    }
  } catch (error) {
    showToast('Fallo al conectar con el servidor', 'error');
  }
}

function startMigrationPolling() {
  // Poll stats and status every 2 seconds
  migrationInterval = setInterval(() => {
    // Only fetch if tab is dashboard or if migration is running
    if (currentTab === 'dashboard' || (stats.migration && stats.migration.running)) {
      loadStats();
    }
  }, 2000);
}

// ----------------------------------------------------
// Modals and Toasts Utilities
// ----------------------------------------------------

function openModal(id) {
  document.getElementById(id).classList.add('active');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('active');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  
  let emoji = 'ℹ️';
  if (type === 'success') emoji = '✅';
  if (type === 'error') emoji = '❌';
  if (type === 'warning') emoji = '⚠️';

  toast.innerHTML = `
    <span>${emoji}</span>
    <span>${message}</span>
  `;
  
  container.appendChild(toast);

  // Automatically remove toast after 4.5s
  setTimeout(() => {
    toast.classList.add('removing');
    toast.addEventListener('animationend', () => {
      toast.remove();
    });
  }, 4500);
}
