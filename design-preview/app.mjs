import { INITIAL_MOCK_DATA } from './mock-data.mjs'

const state = {
  direction: 'A', // 'A' | 'B' | 'C'
  role: 'student', // 'student' | 'faculty' | 'admin'
  screen: 'dashboard', // 'dashboard' | 'achievements' | 'form'
  theme: 'light', // 'light' | 'dark'
  railExpanded: false,
  mobileMenuOpen: false,
  searchQuery: '',
  categoryFilter: 'ALL',
  statusFilter: 'ALL',
  selectedId: 'ac-1',
  formStep: 1,
  formShowOptional: false,
  formDraft: { title: '', category: 'Hackathon', level: 'National', date: '2026-03-10', summary: '', evidenceName: '' },
  toast: '',
  data: structuredClone(INITIAL_MOCK_DATA),
}

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function badgeClass(status) {
  if (status === 'Verified') return 'badge badge-verified'
  if (status === 'Pending') return 'badge badge-pending'
  return 'badge badge-revision'
}

function filteredAchievements() {
  const q = state.searchQuery.trim().toLowerCase()
  return state.data.student.achievements.filter((a) => {
    if (state.categoryFilter !== 'ALL' && a.category !== state.categoryFilter) return false
    if (state.statusFilter !== 'ALL' && a.status !== state.statusFilter) return false
    if (q && !a.title.toLowerCase().includes(q) && !a.summary.toLowerCase().includes(q)) return false
    return true
  })
}

function renderDashboardContent() {
  if (state.role === 'student') {
    const s = state.data.student
    return `
      <div class="kpi-strip">
        <div class="kpi-cell"><div class="text-secondary">Semester</div><div class="kpi-val">Sem ${s.semester}</div></div>
        <div class="kpi-cell"><div class="text-secondary">Cumulative GPA</div><div class="kpi-val">${esc(s.cgpa)}</div></div>
        <div class="kpi-cell"><div class="text-secondary">Credits Earned</div><div class="kpi-val">${esc(s.credits)}</div></div>
        <div class="kpi-cell"><div class="text-secondary">Verified Records</div><div class="kpi-val">${s.achievements.filter((a) => a.status === 'Verified').length} / ${s.achievements.length}</div></div>
      </div>

      <section class="panel" style="margin-top: 20px;">
        <div style="padding: 16px 18px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; gap: 12px;">
          <div>
            <h2 class="section-title">Academic Profile &amp; Projects</h2>
            <div class="text-secondary">${esc(s.programme)} &bull; ${esc(s.education)}</div>
          </div>
          <button type="button" class="btn btn-secondary" data-nav="achievements">All Achievements</button>
        </div>
        <div class="row-list">
          ${s.projects
            .map(
              (p) => `
            <div class="row-item">
              <div>
                <div style="font-weight: 600;">${esc(p.title)}</div>
                <div class="text-secondary">${esc(p.stack)} &bull; ${esc(p.date)}</div>
              </div>
              <span class="${badgeClass(p.status)}">${esc(p.status)}</span>
            </div>`,
            )
            .join('')}
        </div>
      </section>
    `
  }

  if (state.role === 'faculty') {
    const f = state.data.faculty
    return `
      <div class="kpi-strip">
        <div class="kpi-cell"><div class="text-secondary">Employee ID</div><div class="kpi-val" style="font-size:20px;">${esc(f.employeeId)}</div></div>
        <div class="kpi-cell"><div class="text-secondary">Weekly Load</div><div class="kpi-val">${f.teachingLoads.reduce((a, b) => a + b.hours, 0)} hrs</div></div>
        <div class="kpi-cell"><div class="text-secondary">Publications</div><div class="kpi-val">${f.researchCount}</div></div>
        <div class="kpi-cell"><div class="text-secondary">Active Grants</div><div class="kpi-val">${f.grantsCount}</div></div>
      </div>

      <section class="panel" style="margin-top: 20px;">
        <div style="padding: 16px 18px; border-bottom: 1px solid var(--border);">
          <h2 class="section-title">Current Teaching Workload (AY ${esc(state.data.institution.academicYear)})</h2>
          <div class="text-secondary">${esc(f.qualifications)}</div>
        </div>
        <div class="row-list">
          ${f.teachingLoads
            .map(
              (tl) => `
            <div class="row-item">
              <div>
                <div style="font-weight: 600;">${esc(tl.code)}: ${esc(tl.name)} (${esc(tl.division)})</div>
                <div class="text-secondary">Semester ${tl.semester} &bull; ${tl.hours} hrs/week &bull; ${tl.students} students</div>
              </div>
              <span class="badge badge-verified">Active</span>
            </div>`,
            )
            .join('')}
        </div>
      </section>
    `
  }

  const inst = state.data.institution
  return `
    <div class="kpi-strip">
      <div class="kpi-cell"><div class="text-secondary">Active Students</div><div class="kpi-val">${inst.students}</div></div>
      <div class="kpi-cell"><div class="text-secondary">Faculty Members</div><div class="kpi-val">${inst.faculty}</div></div>
      <div class="kpi-cell"><div class="text-secondary">Pending Queue</div><div class="kpi-val">${inst.pendingVerifications}</div></div>
      <div class="kpi-cell"><div class="text-secondary">Verification Rate</div><div class="kpi-val">${esc(inst.verifiedRate)}</div></div>
    </div>

    <section class="panel" style="margin-top: 20px;">
      <div style="padding: 16px 18px; border-bottom: 1px solid var(--border);">
        <h2 class="section-title">Departments — ${esc(inst.shortName)}</h2>
        <div class="text-secondary">Academic Year ${esc(inst.academicYear)}</div>
      </div>
      <div class="row-list">
        ${state.data.admin.departments
          .map(
            (d) => `
          <div class="row-item">
            <div>
              <div style="font-weight: 600;">${esc(d.code)} &mdash; ${esc(d.name)}</div>
              <div class="text-secondary">${d.students} students &bull; ${d.faculty} faculty</div>
            </div>
            <span class="badge ${d.pending > 4 ? 'badge-pending' : 'badge-verified'}">${d.pending} pending</span>
          </div>`,
          )
          .join('')}
      </div>
    </section>
  `
}

function renderPendingRail() {
  const items =
    state.role === 'student'
      ? state.data.student.pendingActions
      : state.role === 'faculty'
        ? state.data.faculty.pendingActions
        : state.data.admin.recentActivity.map((a) => ({ id: a.id, title: a.text, due: a.time }))

  return `
    <aside class="panel" style="padding: 18px;">
      <h2 class="section-title">${state.role === 'admin' ? 'Institutional Activity' : 'Pending Actions'}</h2>
      <div class="row-list" style="margin-top: 10px;">
        ${items
          .map(
            (item) => `
          <div style="padding: 12px 0; border-bottom: 1px solid var(--border);">
            <div style="font-weight: 600; font-size: 15px;">${esc(item.title)}</div>
            <div class="text-secondary" style="margin-top: 4px;">${esc(item.due)}</div>
          </div>`,
          )
          .join('')}
      </div>
      <button type="button" class="btn btn-primary" style="width: 100%; margin-top: 16px;" data-nav="form">
        + Add New Record
      </button>
    </aside>
  `
}

function renderAchievementsList(selectable = false) {
  const list = filteredAchievements()
  return `
    <section class="panel" style="padding: 18px;">
      <div class="filter-bar">
        <input id="ach-search" class="input" type="search" placeholder="Search achievements by title or summary..." value="${esc(state.searchQuery)}" aria-label="Search achievements" />
        <select id="ach-cat" class="select" aria-label="Filter by category">
          <option value="ALL" ${state.categoryFilter === 'ALL' ? 'selected' : ''}>All Categories</option>
          <option value="Hackathon" ${state.categoryFilter === 'Hackathon' ? 'selected' : ''}>Hackathon</option>
          <option value="Technical" ${state.categoryFilter === 'Technical' ? 'selected' : ''}>Technical</option>
          <option value="Coding" ${state.categoryFilter === 'Coding' ? 'selected' : ''}>Coding</option>
          <option value="Social" ${state.categoryFilter === 'Social' ? 'selected' : ''}>Social</option>
          <option value="Certification" ${state.categoryFilter === 'Certification' ? 'selected' : ''}>Certification</option>
        </select>
        <select id="ach-status" class="select" aria-label="Filter by status">
          <option value="ALL" ${state.statusFilter === 'ALL' ? 'selected' : ''}>All Statuses</option>
          <option value="Verified" ${state.statusFilter === 'Verified' ? 'selected' : ''}>Verified</option>
          <option value="Pending" ${state.statusFilter === 'Pending' ? 'selected' : ''}>Pending</option>
          <option value="Needs Revision" ${state.statusFilter === 'Needs Revision' ? 'selected' : ''}>Needs Revision</option>
        </select>
      </div>

      <div class="text-secondary" style="margin-top: 12px;">Showing ${list.length} of ${state.data.student.achievements.length} records</div>

      <div class="row-list" style="margin-top: 10px;">
        ${
          list.length === 0
            ? `<div style="padding: 28px 12px; text-align: center;" class="text-secondary">No achievements match your filters. Try clearing search or status.</div>`
            : list
                .map(
                  (a) => `
          <div class="row-item ${selectable ? 'selectable' : ''} ${selectable && state.selectedId === a.id ? 'selected' : ''}" ${selectable ? `data-select-id="${esc(a.id)}"` : ''}>
            <div style="flex: 1 1 320px;">
              <div style="font-weight: 600;">${esc(a.title)}</div>
              <div class="text-secondary" style="margin-top: 2px;">${esc(a.category)} &bull; ${esc(a.level)} &bull; ${esc(a.date)}</div>
              <div class="text-secondary" style="margin-top: 4px;">${esc(a.summary)}</div>
            </div>
            <span class="${badgeClass(a.status)}">${esc(a.status)}</span>
          </div>`,
                )
                .join('')
        }
      </div>
    </section>
  `
}

function renderProgressiveForm(guided = false) {
  const d = state.formDraft
  const step = guided ? state.formStep : 0
  return `
    <section class="panel" style="padding: 22px;">
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 16px;">
        <div>
          <h2 class="section-title">Add Achievement or Project</h2>
          <div class="text-secondary">Progressive form — complete core details first, add optional evidence when ready.</div>
        </div>
      </div>

      ${
        guided
          ? `<div class="step-pills">
              <button type="button" class="step-pill" aria-current="${step === 1 ? 'step' : 'false'}" data-step="1">1. Core Details</button>
              <button type="button" class="step-pill" aria-current="${step === 2 ? 'step' : 'false'}" data-step="2">2. Date &amp; Outcome</button>
              <button type="button" class="step-pill" aria-current="${step === 3 ? 'step' : 'false'}" data-step="3">3. Evidence &amp; Save</button>
            </div>`
          : ''
      }

      <form id="record-form">
        ${
          !guided || step === 1
            ? `<div class="form-grid">
                <div class="form-span-2">
                  <label for="f-title" class="field-label">Achievement or Project Title</label>
                  <input id="f-title" name="title" class="input" required placeholder="e.g. Smart India Hackathon 2026 Winner" value="${esc(d.title)}" />
                </div>
                <div>
                  <label for="f-cat" class="field-label">Category</label>
                  <select id="f-cat" name="category" class="select">
                    ${['Hackathon', 'Technical', 'Coding', 'Social', 'Certification']
                      .map((c) => `<option value="${c}" ${d.category === c ? 'selected' : ''}>${c}</option>`)
                      .join('')}
                  </select>
                </div>
                <div>
                  <label for="f-level" class="field-label">Recognition Level</label>
                  <select id="f-level" name="level" class="select">
                    ${['Institute', 'District', 'State', 'National', 'Global']
                      .map((l) => `<option value="${l}" ${d.level === l ? 'selected' : ''}>${l}</option>`)
                      .join('')}
                  </select>
                </div>
              </div>`
            : ''
        }

        ${
          !guided
            ? `<div style="margin-top: 16px;">
                <button type="button" id="toggle-optional-btn" class="btn btn-secondary">
                  ${state.formShowOptional ? 'Hide Date &amp; Evidence Details' : 'Add Date, Summary &amp; Evidence (Optional)'}
                </button>
              </div>`
            : ''
        }

        ${
          (guided && step === 2) || (!guided && state.formShowOptional)
            ? `<div class="form-grid" style="margin-top: 16px;">
                <div>
                  <label for="f-date" class="field-label">Activity Date</label>
                  <input id="f-date" name="date" type="date" class="input" value="${esc(d.date)}" />
                </div>
                <div class="form-span-2">
                  <label for="f-summary" class="field-label">Brief Outcome Summary</label>
                  <textarea id="f-summary" name="summary" class="textarea" placeholder="Describe your contribution, team role, or outcome...">${esc(d.summary)}</textarea>
                </div>
              </div>`
            : ''
        }

        ${
          (guided && step === 3) || (!guided && state.formShowOptional)
            ? `<div class="form-grid" style="margin-top: 16px;">
                <div class="form-span-2">
                  <label for="f-evidence" class="field-label">Supporting Certificate / Reference (Optional)</label>
                  <input id="f-evidence" name="evidenceName" class="input" placeholder="e.g. SIH_2026_Certificate.pdf" value="${esc(d.evidenceName)}" />
                  <div class="text-secondary" style="margin-top: 6px;">Accepted formats: PDF, PNG, JPG. Virus-scanned before verification.</div>
                </div>
              </div>`
            : ''
        }

        <div style="display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; margin-top: 22px;">
          <div style="display: flex; gap: 10px;">
            ${guided && step > 1 ? `<button type="button" class="btn btn-secondary" data-step="${step - 1}">Back</button>` : ''}
            ${guided && step < 3 ? `<button type="button" class="btn btn-primary" data-step="${step + 1}">Continue</button>` : `<button type="submit" class="btn btn-primary">Save Record</button>`}
          </div>
          <button type="button" class="btn btn-ghost" data-nav="achievements">Cancel</button>
        </div>
      </form>
    </section>
  `
}

function pageHeading() {
  if (state.screen === 'achievements') return 'Student Achievements'
  if (state.screen === 'form') return 'Record New Submission'
  if (state.role === 'student') return `${state.data.student.name} — Student Portal`
  if (state.role === 'faculty') return `${state.data.faculty.name} — Faculty Portal`
  return `${state.data.institution.shortName} — Admin Command`
}

function renderDirectionA() {
  const navItems = [
    { id: 'dashboard', label: 'Overview' },
    { id: 'achievements', label: 'Achievements' },
    { id: 'form', label: 'Add Record' },
  ]
  const body =
    state.screen === 'dashboard'
      ? `${renderDashboardContent()}`
      : state.screen === 'achievements'
        ? renderAchievementsList(false)
        : renderProgressiveForm(false)

  return `
    <header class="dirA-header">
      <div class="dirA-topbar">
        <div class="brand-mark"><span class="brand-badge">A</span><span>Attainly</span></div>
        <nav class="dirA-nav desktop-only" aria-label="Primary navigation">
          ${navItems.map((n) => `<button type="button" class="dirA-nav-btn" aria-current="${state.screen === n.id ? 'page' : 'false'}" data-nav="${n.id}">${n.label}</button>`).join('')}
        </nav>
        <div style="display: flex; align-items: center; gap: 8px;">
          <button type="button" class="btn btn-primary desktop-only" data-nav="form">+ New Record</button>
          <button type="button" id="mobile-menu-btn" class="btn btn-secondary mobile-only" aria-expanded="${state.mobileMenuOpen}">Menu</button>
        </div>
      </div>
      ${
        state.mobileMenuOpen
          ? `<div class="mobile-drawer mobile-only">
              ${navItems.map((n) => `<button type="button" class="dirA-nav-btn" style="text-align:left;" aria-current="${state.screen === n.id ? 'page' : 'false'}" data-nav="${n.id}">${n.label}</button>`).join('')}
            </div>`
          : ''
      }
    </header>
    <div class="dirA-subnav-wrap">
      <div class="dirA-subnav">
        <div>
          <div class="text-secondary">${esc(state.data.institution.name)}</div>
          <h1 class="page-title" style="margin-top: 4px; margin-bottom: 12px;">${esc(pageHeading())}</h1>
        </div>
        <div class="dirA-tabs" role="tablist">
          ${navItems.map((n) => `<button type="button" class="dirA-tab" role="tab" aria-selected="${state.screen === n.id}" data-nav="${n.id}">${n.label}</button>`).join('')}
        </div>
      </div>
    </div>
    <main class="dirA-main ${state.screen === 'form' ? 'single-col' : ''}">
      <div>${body}</div>
      ${state.screen === 'form' ? '' : renderPendingRail()}
    </main>
  `
}

function renderDirectionB() {
  const selected = state.data.student.achievements.find((a) => a.id === state.selectedId) || state.data.student.achievements[0]
  const navItems = [
    { id: 'dashboard', icon: '⊞', label: 'Overview' },
    { id: 'achievements', icon: '★', label: 'Achievements' },
    { id: 'form', icon: '+', label: 'New Record' },
  ]
  const leftPane =
    state.screen === 'dashboard' ? renderDashboardContent() : renderAchievementsList(true)
  const rightPane =
    state.screen === 'form'
      ? renderProgressiveForm(false)
      : selected && state.screen === 'achievements'
        ? `<aside class="panel" style="padding: 20px;">
            <div style="display:flex; justify-content:space-between; align-items:start; gap:10px;">
              <h2 class="section-title">${esc(selected.title)}</h2>
              <span class="${badgeClass(selected.status)}">${esc(selected.status)}</span>
            </div>
            <div class="text-secondary" style="margin-top:8px;">${esc(selected.category)} &bull; ${esc(selected.level)} &bull; ${esc(selected.date)}</div>
            <p style="margin-top: 14px;">${esc(selected.summary)}</p>
            <div style="display:flex; gap:10px; margin-top: 18px;">
              <button type="button" class="btn btn-primary" data-nav="form">Add Similar</button>
              <button type="button" class="btn btn-secondary" data-nav="dashboard">Back to Overview</button>
            </div>
          </aside>`
        : renderPendingRail()

  return `
    <div class="dirB-shell ${state.railExpanded ? 'expanded' : ''}">
      <aside class="dirB-rail" aria-label="Collapsible workspace navigation">
        <button type="button" id="toggle-rail-btn" class="dirB-rail-btn" title="Expand or collapse sidebar">
          <span style="width: 24px; text-align:center;">☰</span>
          <span class="dirB-rail-label">Attainly</span>
        </button>
        ${navItems
          .map(
            (n) => `
          <button type="button" class="dirB-rail-btn" aria-current="${state.screen === n.id ? 'page' : 'false'}" data-nav="${n.id}" title="${n.label}">
            <span style="width: 24px; text-align:center;">${n.icon}</span>
            <span class="dirB-rail-label">${n.label}</span>
          </button>`,
          )
          .join('')}
      </aside>
      <div class="dirB-workspace">
        <div class="dirB-cmdbar">
          <div style="display:flex; align-items:center; gap: 12px;">
            <button type="button" id="mobile-menu-btn" class="btn btn-secondary mobile-only" aria-expanded="${state.mobileMenuOpen}">Menu</button>
            <h1 class="page-title" style="font-size: 26px;">${esc(pageHeading())}</h1>
          </div>
          <div style="display:flex; align-items:center; gap: 10px;">
            <span class="text-secondary desktop-only">${esc(state.data.institution.shortName)} &bull; AY ${esc(state.data.institution.academicYear)}</span>
            <button type="button" class="btn btn-primary" data-nav="form">+ New Record</button>
          </div>
        </div>
        ${
          state.mobileMenuOpen
            ? `<div class="mobile-drawer mobile-only">
                ${navItems.map((n) => `<button type="button" class="dirA-nav-btn" style="text-align:left;" aria-current="${state.screen === n.id ? 'page' : 'false'}" data-nav="${n.id}">${n.label}</button>`).join('')}
              </div>`
            : ''
        }
        <div class="dirB-split">
          <div>${leftPane}</div>
          <div>${rightPane}</div>
        </div>
      </div>
    </div>
  `
}

function renderDirectionC() {
  const s = state.data.student
  const statusLine =
    state.role === 'student'
      ? `<span><strong>${esc(s.programme)}</strong></span><span>Sem ${s.semester}</span><span>CGPA ${esc(s.cgpa)}</span><span>${s.pendingActions.length} Pending Actions</span>`
      : state.role === 'faculty'
        ? `<span><strong>${esc(state.data.faculty.designation)}</strong></span><span>${state.data.faculty.teachingLoads.length} Active Classes</span><span>${state.data.faculty.researchCount} Publications</span>`
        : `<span><strong>${esc(state.data.institution.shortName)}</strong></span><span>${state.data.institution.students} Students</span><span>${state.data.institution.pendingVerifications} Pending Queue</span>`

  const content =
    state.screen === 'dashboard'
      ? `${renderPendingRail()}${renderDashboardContent()}`
      : state.screen === 'achievements'
        ? renderAchievementsList(false)
        : renderProgressiveForm(true)

  return `
    <header class="dirC-header">
      <div class="dirC-header-inner">
        <div class="brand-mark"><span class="brand-badge">A</span><span>Attainly</span></div>
        <div class="desktop-only" style="display:flex; gap: 8px;">
          <button type="button" class="btn ${state.screen === 'dashboard' ? 'btn-primary' : 'btn-ghost'}" data-nav="dashboard">Home</button>
          <button type="button" class="btn ${state.screen === 'achievements' ? 'btn-primary' : 'btn-ghost'}" data-nav="achievements">Records</button>
          <button type="button" class="btn ${state.screen === 'form' ? 'btn-primary' : 'btn-secondary'}" data-nav="form">+ Add</button>
        </div>
      </div>
    </header>
    <main class="dirC-main">
      <div>
        <h1 class="page-title">${esc(pageHeading())}</h1>
      </div>
      <div class="dirC-status-strip">${statusLine}</div>
      ${content}
    </main>
    <nav class="dirC-bottom-nav" aria-label="Mobile bottom navigation">
      <button type="button" class="dirC-bottom-btn" aria-current="${state.screen === 'dashboard' ? 'page' : 'false'}" data-nav="dashboard">Home</button>
      <button type="button" class="dirC-bottom-btn" aria-current="${state.screen === 'achievements' ? 'page' : 'false'}" data-nav="achievements">Records</button>
      <button type="button" class="dirC-bottom-btn" aria-current="${state.screen === 'form' ? 'page' : 'false'}" data-nav="form">+ Add</button>
      <button type="button" class="dirC-bottom-btn" id="bottom-theme-btn">${state.theme === 'light' ? 'Dark' : 'Light'}</button>
    </nav>
  `
}

function render() {
  document.documentElement.setAttribute('data-theme', state.theme)
  const root = document.getElementById('preview-root')
  const shell =
    state.direction === 'A'
      ? renderDirectionA()
      : state.direction === 'B'
        ? renderDirectionB()
        : renderDirectionC()

  root.innerHTML = `
    <div class="preview-bar" role="region" aria-label="Design Prototype Switcher">
      <div class="preview-bar-group">
        <span class="preview-tag">Direction:</span>
        <button type="button" class="p-pill" data-dir="A" aria-pressed="${state.direction === 'A'}">A. Modern Workspace</button>
        <button type="button" class="p-pill" data-dir="B" aria-pressed="${state.direction === 'B'}">B. Adaptive Workspace</button>
        <button type="button" class="p-pill" data-dir="C" aria-pressed="${state.direction === 'C'}">C. Unified App</button>
      </div>
      <div class="preview-bar-group">
        <span class="preview-tag">Role:</span>
        <button type="button" class="p-pill" data-role="student" aria-pressed="${state.role === 'student'}">Student</button>
        <button type="button" class="p-pill" data-role="faculty" aria-pressed="${state.role === 'faculty'}">Faculty</button>
        <button type="button" class="p-pill" data-role="admin" aria-pressed="${state.role === 'admin'}">Admin</button>
        <button type="button" class="p-pill" id="theme-toggle-btn">${state.theme === 'light' ? 'Dark Mode' : 'Light Mode'}</button>
      </div>
    </div>
    ${state.toast ? `<div role="status" style="max-width:1200px;margin:12px auto 0;padding:12px 18px;border-radius:10px;background:var(--teal-soft);color:var(--teal);font-weight:600;">${esc(state.toast)}</div>` : ''}
    ${shell}
  `

  bindEvents()
}

function syncDraftFromInputs() {
  const title = document.getElementById('f-title')
  const cat = document.getElementById('f-cat')
  const level = document.getElementById('f-level')
  const date = document.getElementById('f-date')
  const summary = document.getElementById('f-summary')
  const evidence = document.getElementById('f-evidence')
  if (title) state.formDraft.title = title.value
  if (cat) state.formDraft.category = cat.value
  if (level) state.formDraft.level = level.value
  if (date) state.formDraft.date = date.value
  if (summary) state.formDraft.summary = summary.value
  if (evidence) state.formDraft.evidenceName = evidence.value
}

function bindEvents() {
  document.querySelectorAll('[data-dir]').forEach((el) => {
    el.addEventListener('click', () => {
      state.direction = el.getAttribute('data-dir')
      state.mobileMenuOpen = false
      render()
    })
  })
  document.querySelectorAll('[data-role]').forEach((el) => {
    el.addEventListener('click', () => {
      state.role = el.getAttribute('data-role')
      state.screen = 'dashboard'
      state.mobileMenuOpen = false
      render()
    })
  })
  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => {
      state.screen = el.getAttribute('data-nav')
      state.mobileMenuOpen = false
      state.toast = ''
      render()
    })
  })
  document.querySelectorAll('[data-step]').forEach((el) => {
    el.addEventListener('click', () => {
      syncDraftFromInputs()
      state.formStep = Number(el.getAttribute('data-step'))
      render()
    })
  })
  document.querySelectorAll('[data-select-id]').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedId = el.getAttribute('data-select-id')
      render()
    })
  })

  document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
    state.theme = state.theme === 'light' ? 'dark' : 'light'
    render()
  })
  document.getElementById('bottom-theme-btn')?.addEventListener('click', () => {
    state.theme = state.theme === 'light' ? 'dark' : 'light'
    render()
  })
  document.getElementById('toggle-rail-btn')?.addEventListener('click', () => {
    state.railExpanded = !state.railExpanded
    render()
  })
  document.getElementById('mobile-menu-btn')?.addEventListener('click', () => {
    state.mobileMenuOpen = !state.mobileMenuOpen
    render()
  })
  document.getElementById('toggle-optional-btn')?.addEventListener('click', () => {
    syncDraftFromInputs()
    state.formShowOptional = !state.formShowOptional
    render()
  })

  const searchEl = document.getElementById('ach-search')
  if (searchEl) {
    searchEl.addEventListener('input', (e) => {
      state.searchQuery = e.target.value
      const pos = e.target.selectionStart
      render()
      const next = document.getElementById('ach-search')
      if (next) {
        next.focus()
        next.setSelectionRange(pos, pos)
      }
    })
  }
  document.getElementById('ach-cat')?.addEventListener('change', (e) => {
    state.categoryFilter = e.target.value
    render()
  })
  document.getElementById('ach-status')?.addEventListener('change', (e) => {
    state.statusFilter = e.target.value
    render()
  })

  document.getElementById('record-form')?.addEventListener('submit', (e) => {
    e.preventDefault()
    syncDraftFromInputs()
    if (!state.formDraft.title.trim()) return
    const newItem = {
      id: `ac-${Date.now()}`,
      title: state.formDraft.title.trim(),
      category: state.formDraft.category,
      level: state.formDraft.level,
      date: state.formDraft.date || '2026-03-10',
      status: 'Pending',
      summary: state.formDraft.summary.trim() || 'Submitted via interactive prototype preview.',
    }
    state.data.student.achievements.unshift(newItem)
    state.selectedId = newItem.id
    state.formDraft = { title: '', category: 'Hackathon', level: 'National', date: '2026-03-10', summary: '', evidenceName: '' }
    state.formStep = 1
    state.screen = 'achievements'
    state.toast = `Saved "${newItem.title}" to local prototype state.`
    render()
  })
}

render()
