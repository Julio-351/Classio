const KEY = 'classio_data';
const SCHEMA_VERSION = 2;

const uid = () => (window.crypto && typeof crypto.randomUUID === 'function')
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2);

const localDate = (date = new Date()) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

const validDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
    const d = new Date(`${value}T12:00:00`);
    return !Number.isNaN(d.getTime()) && localDate(d) === value;
};

const safeColor = value => /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : '';

function emptyParts() {
    return { subjects: [], grades: [], schedule: [], tests: [] };
}

function makeSnapshot(source) {
    return {
        mode: source.mode === 'professional' ? 'professional' : 'regular',
        year: String(source.year || '10.º ano'),
        course: String(source.course || ''),
        ...parts(source),
        updated: Number(source.updated) || Date.now()
    };
}

const list = (a, test) => (Array.isArray(a) ? a : []).filter(x => x && /^[\w-]+$/.test(x.id) && test(x));

function normalizeScores(g) {
    // Compatibilidade: converte avaliações antigas (value/domain) para scores[].
    const source = Array.isArray(g.scores) && g.scores.length
        ? g.scores
        : (g.value !== '' && g.value !== undefined && g.value !== null
            ? [{ domain: g.domain || '', value: g.value }]
            : []);

    return source
        .filter(s => s && s.value !== '' && Number.isFinite(Number(s.value)) && Number(s.value) >= 0 && Number(s.value) <= 20)
        .map(s => ({
            id: s.id && /^[\w-]+$/.test(s.id) ? s.id : uid(),
            domain: String(s.domain || '').trim(),
            value: Number(s.value),
            weight: Number.isFinite(Number(s.weight)) && Number(s.weight) > 0
                ? Math.min(100, Number(s.weight)) : 100
        }));
}

function scoreEntries(g) {
    return Array.isArray(g.scores) ? g.scores : normalizeScores(g);
}

function parts(d) {
    const subjects = list(d.subjects, s => typeof s.name === 'string'),
        ids = new Set(subjects.map(s => s.id));

    const grades = list(d.grades, g => ids.has(g.subjectId)).map(g => {
        const scores = normalizeScores(g);

        if (!scores.length) return null;

        return {
            ...g,
            name: String(g.name || g.kind || 'Avaliação'),
            kind: String(g.kind || 'Outro'),
            scores,
            value: scores.reduce((sum, score) => sum + score.value, 0) / scores.length,
            domain: scores.length === 1 ? scores[0].domain : '',
            date: validDate(g.date) ? String(g.date) : ''
        };
    }).filter(Boolean);

    return {
        subjects,
        grades,
        schedule: list(d.schedule, x =>
            typeof x.start === 'string' && typeof x.end === 'string' &&
            /^\d{2}:\d{2}$/.test(x.start) && /^\d{2}:\d{2}$/.test(x.end) &&
            x.start < x.end && ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira'].includes(x.day)
        ).map(x => ({ ...x, subject: String(x.subject || '').trim(), room: String(x.room || ''), teacher: String(x.teacher || '') })),
        tests: list(d.tests, t => ids.has(t.subjectId) && validDate(t.date))
    };
}

function clean(d) {
    if (!d || typeof d !== 'object' || !Array.isArray(d.subjects) || !Array.isArray(d.grades)) return null;

    const archive = {};
    if (d.archive && typeof d.archive === 'object' && !Array.isArray(d.archive)) {
        for (const [k, value] of Object.entries(d.archive)) {
            if (!/^\d{4}\/\d{4}$/.test(k) || !value || typeof value !== 'object') continue;
            const archived = parts(value);
            archive[k] = {
                mode: ['regular', 'professional'].includes(value.mode) ? value.mode : '',
                year: String(value.year || d.year || '10.º ano'),
                course: String(value.course || ''),
                ...archived,
                updated: Number(value.updated) || 0
            };
        }
    }

    const prefs = d.preferences && typeof d.preferences === 'object' ? d.preferences : {};
    return {
        schemaVersion: SCHEMA_VERSION,
        mode: d.mode === 'professional' ? 'professional' : 'regular',
        year: String(d.year || '10.º ano'),
        schoolYear: String(d.schoolYear || '2026/2027'),
        course: String(d.course || ''),
        ...parts(d),
        archive,
        preferences: { theme: ['light', 'dark', 'system'].includes(prefs.theme) ? prefs.theme : 'system' },
        owner: String(d.owner || ''),
        updated: Number(d.updated) || 0
    };
}

let storageRecovered = false;
let storageWarning = '';

function readStored(key) {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return { raw, data: clean(JSON.parse(raw)) };
}

function load() {
    let raw = null;
    try {
        const current = readStored(KEY);
        raw = current?.raw || null;
        if (current?.data) return current.data;
        if (raw) localStorage.setItem(KEY + '_corrupt', raw);
    } catch (error) {
        try { if (raw) localStorage.setItem(KEY + '_corrupt', raw); } catch { }
        storageWarning = 'Os dados principais não puderam ser lidos.';
    }

    try {
        const backup = readStored(KEY + '_backup');
        if (backup?.data) {
            storageRecovered = true;
            storageWarning = 'A Classio recuperou automaticamente a última cópia de segurança disponível.';
            return backup.data;
        }
    } catch { }
    return null;
}

let data = load();

const subName = g => data.subjects.find(s => s.id === g.subjectId)?.name || '—';
const day = d => d ? d.split('-').reverse().join('/') : '';

function linkLabels() {
    document.querySelectorAll('.field').forEach((f, i) => {
        const c = f.querySelector('input,select');
        const l = f.querySelector('label');

        if (c && l) {
            c.id ||= 'f' + i;
            l.htmlFor = c.id;
        }
    });
}

let page = 'home';

const $ = s => document.querySelector(s);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
}[c]));

function save(options = {}) {
    if (!data) return false;
    data.schemaVersion = SCHEMA_VERSION;
    data.updated = Date.now();

    try {
        const previous = localStorage.getItem(KEY);
        if (previous && options.backup !== false) {
            let previousIsValid = false;
            try { previousIsValid = !!clean(JSON.parse(previous)); } catch { previousIsValid = false; }
            if (previousIsValid) {
                try { localStorage.setItem(KEY + '_backup', previous); } catch { /* não impedir a gravação principal */ }
            }
        }
        localStorage.setItem(KEY, JSON.stringify(data));
        storageWarning = '';
        render();
        return true;
    } catch (error) {
        console.error('Classio storage error:', error);
        toast('Não foi possível guardar. O armazenamento do navegador pode estar cheio. Exporta os teus dados.');
        return false;
    }
}

function avg(a) {
    return a.length ? a.reduce((s, x) => s + Number(x), 0) / a.length : null;
}

function fmt(v) {
    return v === null ? '—' : v.toFixed(1).replace('.', ',');
}

function gradeClass(v) {
    return v < 9.5 ? 'red' : v < 14 ? 'yellow' : 'green';
}

function grade(v) {
    return `<span class="grade ${gradeClass(v)}">${Number(v).toLocaleString('pt-PT', { maximumFractionDigits: 1 })}</span>`;
}

function toast(t) {
    let x = $('#toast');

    x.textContent = t;
    x.classList.add('show');

    clearTimeout(toast.t);

    toast.t = setTimeout(() => x.classList.remove('show'), 2600);
}

function applyTheme() {
    const theme = data?.preferences?.theme || 'system';
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme === 'system' ? '' : theme;
}

function init() {
    if (!data) {
        $('#setupScreen').classList.remove('hidden');
        return;
    }

    $('#app').classList.remove('hidden');

    applyTheme();
    render();
    if (storageWarning) toast(storageWarning);
}

$('#setupForm').addEventListener('submit', e => {
    e.preventDefault();

    data = {
        mode: $('#setupMode').value,
        year: $('#setupYear').value,
        schoolYear: $('#setupSchoolYear').value,
        course: $('#setupCourse').value,
        subjects: [],
        grades: [],
        schedule: [],
        tests: [],
        archive: {},
        preferences: { theme: 'system' },
        schemaVersion: SCHEMA_VERSION,
        owner: '',
        updated: 0
    };

    if (!save()) return;

    $('#setupScreen').classList.add('hidden');
    $('#app').classList.remove('hidden');

    render();
});

function nav(p) {
    page = p;

    document.querySelectorAll('[data-page]').forEach(b =>
        b.classList.toggle('active', b.dataset.page === p)
    );

    render();
}

document.addEventListener('click', e => {
    const p = e.target.closest('[data-page]');
    const a = e.target.closest('[data-action]');

    if (p) {
        nav(p.dataset.page);
        window.scrollTo(0, 0);
    } else if (a) {
        action(a.dataset.action, a.dataset.id || a.dataset.date);
    }
});

document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeModal();
});

window.addEventListener('storage', e => {
    if (e.key === KEY) {
        data = load();
        data ? render() : location.reload();
    }
});

function title() {
    return ({
        home: 'Visão geral',
        subjects: 'Disciplinas',
        grades: 'Avaliações',
        schedule: 'Horário',
        settings: 'Definições',
        agenda: 'Agenda',
        stats: 'Estatísticas'
    })[page];
}

function render() {
    if (!data) return;

    $('#pageTitle').textContent = title();
    $('#topMeta').textContent = `${data.year} · ${data.schoolYear}`;
    $('#sideSchool').textContent = data.course || data.year;

    document.querySelectorAll('[data-page]').forEach(b => {
        const active = b.dataset.page === page;

        b.classList.toggle('active', active);

        if (active) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
    });

    let c = $('#pageContent');

    if (page === 'home') c.innerHTML = home();
    if (page === 'subjects') c.innerHTML = subjects();
    if (page === 'grades') c.innerHTML = grades();
    if (page === 'schedule') c.innerHTML = schedule();
    if (page === 'settings') c.innerHTML = settings();
    if (page === 'agenda') c.innerHTML = agenda();
    if (page === 'stats') c.innerHTML = statistics();

    applyTheme();
    bindPage();
}

function overall() {
    return avg(data.subjects.map(s => subAvg(s)).filter(v => v !== null));
}

const COLORS = [
    '#3d68f0',
    '#e0662d',
    '#12956a',
    '#9b4dd8',
    '#c9931a',
    '#0f8fb3',
    '#d63a78',
    '#5b8a1f'
];

const color = id => {
    const subject = data.subjects.find(s => s.id === id);
    return safeColor(subject?.color) || COLORS[Math.max(0, data.subjects.findIndex(s => s.id === id)) % COLORS.length];
};

const DAYS = [
    'Segunda-feira',
    'Terça-feira',
    'Quarta-feira',
    'Quinta-feira',
    'Sexta-feira'
];

const ruler = (v, mini) =>
    `<div class="ruler${mini ? ' mini' : ''}" role="img" aria-label="Média: ${fmt(v)} em 20">${v === null ? '' : `<i style="left:${v * 5}%"></i>`}</div>`;

const slot = (x, del) =>
    `<div class="slot" style="--c:${color(data.subjects.find(s => s.name.toLowerCase() === String(x.subject).toLowerCase())?.id)}">
        <div>
            <strong>${esc(x.subject)}</strong><br>
            ${esc(x.start)}–${esc(x.end)}${x.room ? ', ' + esc(x.room) : ''}${x.teacher ? `<br><small>${esc(x.teacher)}</small>` : ''}
        </div>
        ${del ? `<div class="slot-actions"><button type="button" data-action="edit-slot" aria-label="Editar aula" data-id="${x.id}">Editar</button><button type="button" data-action="delete-slot" aria-label="Eliminar aula" data-id="${x.id}">×</button></div>` : ''}
    </div>`;

const byStart = (a, b) => a.start.localeCompare(b.start);

function home() {
    const a = overall();
    const v = data.grades.flatMap(g => scoreEntries(g).map(score => score.value));
    const h = new Date().getHours();

    const msg = a === null
        ? 'Regista a primeira nota para veres a tua média.'
        : a < 9.5
            ? 'Ainda dá para subir. Começa pela disciplina com a média mais baixa.'
            : a < 14
                ? 'Estás com positiva. O próximo teste pode fazer a diferença.'
                : 'Excelente trabalho. Mantém o ritmo!';

    const todayIndex = new Date().getDay();
    const todayName = todayIndex >= 1 && todayIndex <= 5 ? DAYS[todayIndex - 1] : '';
    const classes = data.schedule
        .filter(x => x.day === todayName)
        .sort(byStart)
        .map(x => slot(x))
        .join('');

    const recent = [...data.grades]
        .sort((x, y) => y.date.localeCompare(x.date))
        .slice(0, 4)
        .map(g => `
            <div class="list-row recent-assessment" style="--c:${color(g.subjectId)}">
                <div class="grow">
                    <strong><span class="dot"></span> ${esc(subName(g))}</strong>
                    <small>${esc(g.name)}</small>
                    <div class="recent-scores">
                        ${scoreEntries(g).map(score => `
                            <span class="recent-score">
                                <small>${esc(score.domain || 'Sem domínio')}</small>
                                ${grade(score.value)}
                            </span>
                        `).join('')}
                    </div>
                </div>
            </div>
        `).join('');

    const box = (title, to, rows, empty) =>
        `<div class="card">
            <div class="section-head">
                <h3>${title}</h3>
                <button class="btn" data-page="${to}">Ver tudo</button>
            </div>
            ${rows || `<div class="empty">${empty}</div>`}
        </div>`;

    return `
        <div class="hero">
            <h2>${h >= 5 && h < 12 ? 'Bom dia' : h >= 12 && h < 20 ? 'Boa tarde' : 'Boa noite'}!</h2>
            <p>${msg}</p>
            <div class="hero-score">${fmt(a)}<small>média geral</small></div>
            ${ruler(a)}
            <div class="scale">
                <span>0</span>
                <span>10</span>
                <span>20</span>
            </div>
            <div class="hero-foot">
                <span>Nota mais alta <b>${fmt(v.length ? Math.max(...v) : null)}</b></span>
                <span>Nota mais baixa <b>${fmt(v.length ? Math.min(...v) : null)}</b></span>
                <button class="btn primary" data-action="add-grade">＋ Nova avaliação</button>
            </div>
        </div>

        <div class="two">
            ${box('Próximas avaliações', 'agenda', testRows(upcoming().slice(0, 3), true), 'Sem testes marcados.')}
            ${box('Aulas de hoje', 'schedule', classes, 'Hoje não tens aulas registadas.')}
            ${box('Últimas notas', 'grades', recent, 'Ainda não há notas.')}
        </div>`;
}

function subjects() {
    return `
        <div class="welcome">
            <div>
                <h2>Disciplinas</h2>
                <p>Gere as disciplinas e os respetivos professores.</p>
            </div>
            <button class="btn primary" data-action="add-subject">＋ Adicionar disciplina</button>
        </div>

        ${data.subjects.length ? `
            <div class="grid">
                ${data.subjects.map(s => {
                    let gs = data.grades.filter(g => g.subjectId === s.id);

                    return `
                        <div class="card subject" style="--c:${color(s.id)}">
                            <div class="list-row">
                                <div>
                                    <strong>${esc(s.name)}</strong>
                                    <small>${esc(s.teacher || 'Professor não indicado')}</small>
                                </div>
                                <span class="pill">${gs.length} avaliações</span>
                            </div>

                            <div class="stat-value">${fmt(subAvg(s))}</div>
                            ${ruler(subAvg(s), true)}

                            <div class="stat-foot">
                                ${data.mode === 'regular'
                                    ? [1, 2, 3].map(p => `${p}.º P: ${fmt(subAvg(s, p + '.º período'))}`).join(' | ')
                                    : 'Média dos módulos'}
                                ${s.weights ? `<br>${esc(s.weights)}` : ''}
                            </div>

                            <div class="form-actions">
                                <button class="btn" data-action="edit-subject" data-id="${s.id}">Editar</button>
                                <button class="btn danger" data-action="delete-subject" data-id="${s.id}">Eliminar</button>
                            </div>
                        </div>`;
                }).join('')}
            </div>
        ` : '<div class="card"><div class="empty">Ainda não adicionaste disciplinas.</div></div>'}`;
}

let gradeFilterState = { query: '', subjectId: '', period: '' };

function grades() {
    const query = gradeFilterState.query.trim().toLocaleLowerCase('pt-PT');
    const rows = [...data.grades].filter(g => {
        const subject = subName(g);
        const text = [g.name, subject, g.kind, g.period, g.module, ...scoreEntries(g).map(x => x.domain)].join(' ').toLocaleLowerCase('pt-PT');
        return (!query || text.includes(query)) &&
            (!gradeFilterState.subjectId || g.subjectId === gradeFilterState.subjectId) &&
            (!gradeFilterState.period || (data.mode === 'regular' ? g.period : g.module) === gradeFilterState.period);
    }).sort((a, b) =>
        (b.date || '').localeCompare(a.date || '')
    );

    return `
        <div class="welcome">
            <div>
                <h2>Avaliações</h2>
                <p>${data.mode === 'regular'
                    ? 'Regista várias notas por avaliação e associa cada uma ao respetivo domínio.'
                    : 'Regista uma ou várias classificações por módulo, associadas aos respetivos domínios.'}
                </p>
            </div>

            <button class="btn primary" data-action="add-grade">＋ Nova avaliação</button>
        </div>

        <div class="card grade-filters">
            <div class="form-grid">
                <div class="field">
                    <label for="gradeSearch">Pesquisar</label>
                    <input id="gradeSearch" type="search" placeholder="Nome, disciplina, tipo ou domínio" value="${esc(gradeFilterState.query)}">
                </div>
                <div class="field">
                    <label for="gradeSubjectFilter">Disciplina</label>
                    <select id="gradeSubjectFilter">
                        <option value="">Todas as disciplinas</option>
                        ${data.subjects.map(s => `<option value="${s.id}" ${gradeFilterState.subjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
                    </select>
                </div>
                <div class="field">
                    <label for="gradePeriodFilter">${data.mode === 'regular' ? 'Período' : 'Módulo'}</label>
                    <select id="gradePeriodFilter">
                        <option value="">Todos</option>
                        ${[...new Set(data.grades.map(g => data.mode === 'regular' ? g.period : g.module).filter(Boolean))].sort().map(v => `<option value="${esc(v)}" ${gradeFilterState.period === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}
                    </select>
                </div>
            </div>
            <p class="muted filter-count">${rows.length} de ${data.grades.length} avaliações</p>
        </div>

        <div class="card">
            <div class="table-wrap">
                ${rows.length ? `
                    <table class="grades-table">
                        <thead>
                            <tr>
                                <th>Avaliação</th>
                                <th>Disciplina</th>
                                <th>${data.mode === 'regular' ? 'Período' : 'Módulo'}</th>
                                <th>Tipo</th>
                                <th>Data</th>
                                <th>Notas por domínio</th>
                                <th></th>
                            </tr>
                        </thead>

                        <tbody>
                            ${rows.map(g => `
                                <tr>
                                    <td data-label="Avaliação"><strong>${esc(g.name)}</strong></td>
                                    <td data-label="Disciplina">${esc(subName(g))}</td>
                                    <td data-label="${data.mode === 'regular' ? 'Período' : 'Módulo'}">
                                        ${esc((data.mode === 'regular' ? g.period : g.module) || '—')}
                                    </td>
                                    <td data-label="Tipo">${esc(g.kind)}</td>
                                    <td data-label="Data">${esc(day(g.date) || '—')}</td>

                                    <td class="assessment-scores" data-label="Notas">
                                        ${scoreEntries(g).map(score => `
                                            <div class="assessment-score">
                                                <span>${esc(score.domain || 'Sem domínio')}</span>
                                                ${grade(score.value)}
                                            </div>
                                        `).join('')}
                                    </td>

                                    <td class="grade-actions" data-label="Ações">
                                        <button class="btn" data-action="edit-grade" data-id="${g.id}">Editar</button>
                                        <button class="btn danger" data-action="delete-grade" aria-label="Eliminar avaliação" data-id="${g.id}">Eliminar</button>
                                    </td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                ` : `<div class="empty">${data.grades.length ? 'Não foram encontradas avaliações com estes filtros.' : 'Ainda não existem avaliações registadas.'}</div>`}
            </div>
        </div>`;
}

function schedule() {
    const now = DAYS[new Date().getDay() - 1];

    return `
        <div class="welcome">
            <div>
                <h2>Horário</h2>
                <p>A tua semana de aulas, com o dia de hoje destacado.</p>
            </div>

            <button class="btn primary" data-action="add-slot">＋ Adicionar aula</button>
        </div>

        <div class="week">
            ${DAYS.map(d => `
                <div class="card day${d === now ? ' today' : ''}">
                    <h3>${d}</h3>
                    ${data.schedule.filter(x => x.day === d).sort(byStart).map(x => slot(x, true)).join('') || '<small class="muted">Sem aulas</small>'}
                </div>
            `).join('')}
        </div>`;
}

function settings() {
    return `
        <div class="welcome">
            <div>
                <h2>Definições</h2>
                <p>O teu percurso escolar e os teus dados.</p>
            </div>
        </div>

        <div class="card">
            <div class="form-grid">
                <div class="field">
                    <label>Tipo de ensino</label>
                    <select id="setMode">
                        <option value="regular" ${data.mode === 'regular' ? 'selected' : ''}>Ensino regular</option>
                        <option value="professional" ${data.mode === 'professional' ? 'selected' : ''}>Ensino profissional</option>
                    </select>
                </div>

                <div class="field">
                    <label>Ano escolar</label>
                    <select id="setYear">
                        ${['10.º ano', '11.º ano', '12.º ano'].map(y =>
                            `<option ${data.year === y ? 'selected' : ''}>${y}</option>`
                        ).join('')}
                    </select>
                </div>

                <div class="field">
                    <label>Ano letivo</label>
                    <select id="setSchoolYear">
                        ${[...new Set([
                            ...Array.from({ length: 8 }, (_, i) => {
                                const start = 2025 + i;
                                return `${start}/${start + 1}`;
                            }),
                            data.schoolYear,
                            ...Object.keys(data.archive)
                        ])].sort().map(y =>
                            `<option ${y === data.schoolYear ? 'selected' : ''}>${esc(y)}</option>`
                        ).join('')}
                    </select>
                </div>

                <div class="field">
                    <label>Curso</label>
                    <input id="setCourse" value="${esc(data.course)}">
                </div>
                <div class="field">
                    <label>Tema</label>
                    <select id="setTheme">
                        <option value="system" ${(data.preferences?.theme || 'system') === 'system' ? 'selected' : ''}>Automático (sistema)</option>
                        <option value="light" ${data.preferences?.theme === 'light' ? 'selected' : ''}>Claro</option>
                        <option value="dark" ${data.preferences?.theme === 'dark' ? 'selected' : ''}>Escuro</option>
                    </select>
                </div>
            </div>

            <div class="form-actions">
                <button class="btn primary" data-action="save-settings">Guardar alterações</button>
            </div>

            <p class="muted">
                Cada ano letivo tem os seus dados. Muda o ano para começar outro e volta ao anterior para o rever.
            </p>
        </div>

        <div class="section-head">
            <h3>Dados e privacidade</h3>
        </div>

        <div class="card">
            <p class="muted">
                Os teus dados ficam apenas neste navegador. A Classio cria uma cópia automática antes de cada gravação; exporta também um ficheiro para o guardares noutro local.
            </p>
            <p class="muted">Última gravação: ${data.updated ? new Date(data.updated).toLocaleString('pt-PT') : 'Ainda não guardado'} · ${data.subjects.length} disciplinas · ${data.grades.length} avaliações.</p>

            <div class="actions">
                <button class="btn" data-action="export">Exportar dados (.json)</button>
                <button class="btn" data-action="export-csv">Exportar avaliações (.csv)</button>
                <button class="btn" data-action="import">Importar dados</button>
                <button class="btn" data-action="restore-backup">Restaurar cópia automática</button>
                <input id="importFile" type="file" accept=".json,application/json" class="hidden">
                <button class="btn danger" data-action="reset">Apagar todos os dados</button>
            </div>
        </div>

        <div class="section-head">
            <h3>Sobre</h3>
        </div>

        <div class="card">
            <strong>Classio — by Júlio Braga</strong>
            <p class="muted">Gestão escolar pessoal · Versão web</p>
            <p>
                <a href="privacidade.html">Privacidade</a>
                ${window.CLASSIO?.contacto ? ` | <a href="mailto:${esc(window.CLASSIO.contacto)}">Reportar um erro</a>` : ''}
            </p>
        </div>`;
}

function statistics() {
    const averages = data.subjects.map(subject => ({ subject, value: subAvg(subject) }))
        .filter(x => x.value !== null).sort((a, b) => b.value - a.value);
    const values = data.grades.flatMap(g => scoreEntries(g).map(x => x.value));
    const mean = overall();
    const periods = data.mode === 'regular' ? ['1.º período', '2.º período', '3.º período'] : [];
    return `
        <div class="welcome"><div><h2>Estatísticas</h2><p>Acompanha a evolução das tuas classificações e experimenta cenários.</p></div></div>
        <div class="stats-cards">
            <div class="card metric-card"><span>Média geral</span><strong>${fmt(mean)}</strong><small>Escala de 0 a 20</small></div>
            <div class="card metric-card"><span>Disciplinas com notas</span><strong>${averages.length}/${data.subjects.length}</strong><small>Com pelo menos uma classificação</small></div>
            <div class="card metric-card"><span>Avaliações registadas</span><strong>${data.grades.length}</strong><small>${values.length} classificações individuais</small></div>
            <div class="card metric-card"><span>Maior classificação</span><strong>${fmt(values.length ? Math.max(...values) : null)}</strong><small>Escala de 0 a 20</small></div>
        </div>
        <div class="two stats-layout">
            <section class="card"><div class="section-head"><h3>Média por disciplina</h3></div>
                ${averages.length ? `<div class="stat-bars">${averages.map(({ subject, value }) => `<div class="stat-bar-row"><div><strong>${esc(subject.name)}</strong><span>${fmt(value)}</span></div><div class="stat-bar-track"><i style="width:${Math.max(0, Math.min(100, value * 5))}%;--bar-color:${color(subject.id)}"></i></div></div>`).join('')}</div>` : '<div class="empty">Regista classificações para veres as estatísticas.</div>'}
            </section>
            <section class="card"><div class="section-head"><h3>Média por período</h3></div>
                ${periods.length ? data.subjects.map(subject => `<div class="period-stat"><strong>${esc(subject.name)}</strong><div>${periods.map(period => `<span>${period.replace(' período', '')}: <b>${fmt(subAvg(subject, period))}</b></span>`).join('')}</div></div>`).join('') || '<div class="empty">Adiciona disciplinas para comparar períodos.</div>' : '<div class="notice">No ensino profissional, as classificações são organizadas por módulo. A média por período não se aplica.</div>'}
            </section>
        </div>
        <section class="card simulator-card"><div class="section-head"><h3>Simulador de classificações</h3></div>
            <p class="muted">Testa uma nota hipotética sem alterar ou guardar os teus dados.</p>
            ${data.subjects.length ? `<form id="simulatorForm" class="form-grid">
                <div class="field"><label for="simSubject">Disciplina</label><select id="simSubject" name="subjectId">${data.subjects.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></div>
                <div class="field"><label for="simDomain">Domínio</label><select id="simDomain" name="domain"></select></div>
                <div class="field"><label for="simValue">Nota hipotética (0–20)</label><input id="simValue" name="value" type="number" min="0" max="20" step="0.1" value="15" required></div>
                <div class="field"><label for="simWeight">Peso desta nota (%)</label><input id="simWeight" name="weight" type="number" min="1" max="100" value="100" required></div>
                <div class="field"><label for="simPeriod">Período</label><select id="simPeriod" name="period">${data.mode === 'regular' ? periods.map(x => `<option>${x}</option>`).join('') : '<option value="">Todos os módulos</option>'}</select></div>
                <div class="field full"><div id="simResult" class="sim-result" aria-live="polite">Escolhe uma disciplina e introduz uma nota para simular.</div></div>
                <div class="field full"><button class="btn primary" type="submit">Calcular simulação</button></div>
            </form>` : '<div class="empty">Adiciona primeiro uma disciplina para utilizar o simulador.</div>'}
        </section>
    `;
}

function updateSimulator() {
    const form = $('#simulatorForm');
    if (!form) return;
    const fd = new FormData(form);
    const subject = data.subjects.find(x => x.id === fd.get('subjectId'));
    if (!subject) return;
    const domainSelect = $('#simDomain');
    const existing = [...new Set(data.grades.filter(g => g.subjectId === subject.id).flatMap(g => scoreEntries(g).map(x => x.domain)).filter(Boolean))];
    const configured = weights(subject).map(x => x[0]);
    const names = [...new Set(configured.length ? configured : existing)];
    const currentDomain = domainSelect.value;
    domainSelect.innerHTML = names.length
        ? names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('')
        : '<option value="__all__">Média simples</option>';
    if (names.includes(currentDomain)) domainSelect.value = currentDomain;
    const val = Number(fd.get('value'));
    const weight = Number(fd.get('weight'));
    const period = fd.get('period') || '';
    if (!Number.isFinite(val) || val < 0 || val > 20 || !Number.isFinite(weight) || weight <= 0 || weight > 100) {
        $('#simResult').textContent = 'Introduz uma nota entre 0 e 20 e um peso entre 1% e 100%.';
        return;
    }
    const existingGrades = period ? data.grades.filter(g => g.subjectId !== subject.id || g.period === period) : data.grades;
    const simulated = [...existingGrades, { id: 'classio-simulation', subjectId: subject.id, period, scores: [{ domain: domainSelect.value === '__all__' ? '' : domainSelect.value, value: val, weight }] }];
    const current = period ? calculateSubjectAverage(subject, data.grades, period) : subAvg(subject);
    const projected = calculateSubjectAverage(subject, simulated, period);
    $('#simResult').innerHTML = `Média atual: <strong>${fmt(current)}</strong> <span aria-hidden="true">→</span> Média simulada: <strong>${fmt(projected)}</strong>`;
}

const weights = s =>
    String(s?.weights || '')
        .split(';')
        .map(p => p.split('='))
        .map(([n, w]) => [String(n || '').trim(), parseFloat(String(w || '').replace(',', '.'))])
        .filter(([n, w]) => n && Number.isFinite(w) && w > 0);

function weightedAverage(entries) {
    const valid = entries.filter(x => Number.isFinite(Number(x.value)) && Number(x.value) >= 0 && Number(x.value) <= 20);
    const total = valid.reduce((sum, x) => sum + Math.max(0.01, Number(x.weight) || 100), 0);
    return total ? valid.reduce((sum, x) => sum + Number(x.value) * Math.max(0.01, Number(x.weight) || 100), 0) / total : null;
}

function calculateSubjectAverage(s, gradeList, period) {
    const gs = gradeList.filter(g => g.subjectId === s.id && (!period || g.period === period));
    const entries = gs.flatMap(g => scoreEntries(g).map(score => ({ ...score, weight: score.weight || 100 })));
    const W = weights(s);
    if (!entries.length) return null;
    if (!W.length) return weightedAverage(entries);
    const domains = W.map(([name, weight]) => ({
        value: weightedAverage(entries.filter(score =>
            (score.domain || '').trim().toLocaleLowerCase('pt-PT') === name.toLocaleLowerCase('pt-PT')
        )), weight
    })).filter(x => x.value !== null);
    const total = domains.reduce((sum, x) => sum + x.weight, 0);
    return total ? domains.reduce((sum, x) => sum + x.value * x.weight, 0) / total : weightedAverage(entries);
}

function subAvg(s, period) {
    return calculateSubjectAverage(s, data.grades, period);
}

const today = () => localDate();

const upcoming = () =>
    data.tests
        .filter(t => t.date >= today())
        .sort((a, b) => a.date.localeCompare(b.date));

function testRows(l, compact) {
    return l.map(t => {
        const n = Math.round((Date.parse(t.date) - Date.parse(today())) / 864e5);
        const d = new Date(t.date + 'T12:00');

        return `
            <div class="list-row" style="--c:${color(t.subjectId)}">
                <div class="date">
                    <b>${d.getDate()}</b>
                    ${d.toLocaleDateString('pt-PT', { month: 'short' }).replace('.', '')}
                </div>

                <div class="grow">
                    <strong><span class="dot"></span> ${esc(subName(t))}</strong>
                    <small>
                        ${esc(t.kind)},
                        ${n === 0 ? 'hoje' : n === 1 ? 'amanhã' : n > 1 ? `faltam ${n} dias` : 'já passou'}
                        ${t.note ? '. ' + esc(t.note) : ''}
                    </small>
                </div>

                <div class="actions">
                    <button class="btn" data-action="remind" title="Adicionar ao calendário" aria-label="Adicionar ao calendário" data-id="${t.id}">🔔</button>

                    ${compact ? '' : `
                        <button class="btn" data-action="edit-test" aria-label="Editar" data-id="${t.id}">✎</button>
                        <button class="btn danger" data-action="delete-test" aria-label="Eliminar" data-id="${t.id}">×</button>
                    `}
                </div>
            </div>`;
    }).join('');
}

let agendaMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let selectedAgendaDate = today();

function agenda() {
    const year = agendaMonth.getFullYear();
    const month = agendaMonth.getMonth();
    const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const monthLabel = agendaMonth.toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
    const past = data.tests.filter(t => t.date < today()).sort((a, b) => b.date.localeCompare(a.date));
    const days = [];
    for (let i = 0; i < firstWeekday; i++) days.push('<div class="calendar-blank" aria-hidden="true"></div>');
    for (let dayNumber = 1; dayNumber <= daysInMonth; dayNumber++) {
        const date = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNumber).padStart(2, '0')}`;
        const items = data.tests.filter(t => t.date === date);
        days.push(`<button type="button" class="calendar-day${date === today() ? ' is-today' : ''}${date === selectedAgendaDate ? ' is-selected' : ''}${items.length ? ' has-events' : ''}" data-action="calendar-day" data-date="${date}" aria-label="${dayNumber} de ${agendaMonth.toLocaleDateString('pt-PT', { month: 'long' })}, ${items.length} avaliações">
            <span>${dayNumber}</span>${items.length ? `<small>${items.length} ${items.length === 1 ? 'avaliação' : 'avaliações'}</small>` : ''}
        </button>`);
    }
    const selected = data.tests.filter(t => t.date === selectedAgendaDate).sort((a, b) => (a.kind || '').localeCompare(b.kind || ''));
    return `
        <div class="welcome">
            <div><h2>Agenda</h2><p>Organiza testes, trabalhos e outras atividades escolares.</p></div>
            <button class="btn primary" data-action="add-test">＋ Marcar avaliação</button>
        </div>
        <div class="card calendar-card">
            <div class="calendar-toolbar">
                <button class="btn" data-action="calendar-prev" aria-label="Mês anterior">←</button>
                <h3>${esc(monthLabel.charAt(0).toLocaleUpperCase('pt-PT') + monthLabel.slice(1))}</h3>
                <button class="btn" data-action="calendar-next" aria-label="Mês seguinte">→</button>
            </div>
            <div class="calendar-grid calendar-weekdays">${['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(x => `<span>${x}</span>`).join('')}</div>
            <div class="calendar-grid">${days.join('')}</div>
            <div class="calendar-selection">
                <h3>${new Date(`${selectedAgendaDate}T12:00:00`).toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
                ${selected.length ? testRows(selected) : '<div class="empty">Não tens avaliações marcadas para este dia.</div>'}
            </div>
        </div>
        ${upcoming().length ? `<div class="section-head"><h3>Próximas avaliações</h3></div><div class="card">${testRows(upcoming())}</div>` : ''}
        ${past.length ? `<div class="section-head"><h3>Já passaram</h3></div><div class="card">${testRows(past)}</div>` : ''}
    `;
}

function remind(t) {
    const txt = v => String(v)
        .replace(/[\\;,]/g, '\\$&')
        .replace(/[\r\n]+/g, ' ');

    if (!t || !validDate(t.date)) return toast('Esta marcação não tem uma data válida.');
    const name = txt(`${t.kind} de ${subName(t)}`);

    const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Classio//PT',
        'BEGIN:VEVENT',
        `UID:${t.id}@classio`,
        `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`,
        `DTSTART;VALUE=DATE:${t.date.replaceAll('-', '')}`,
        `SUMMARY:${name}`,
        `DESCRIPTION:${txt(t.note || '')}`,
        'BEGIN:VALARM',
        'TRIGGER:-PT6H',
        'ACTION:DISPLAY',
        `DESCRIPTION:${name}`,
        'END:VALARM',
        'END:VEVENT',
        'END:VCALENDAR'
    ].join('\r\n');

    const url = URL.createObjectURL(
        new Blob([ics], { type: 'text/calendar' })
    );

    const a = document.createElement('a');

    a.href = url;
    a.download = 'classio-lembrete.ics';
    a.click();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function resetAll() {
    localStorage.removeItem(KEY);
    localStorage.removeItem(KEY + '_backup');
    localStorage.removeItem(KEY + '_corrupt');
    location.reload();
}

function modal(title, body) {
    $('#modal').innerHTML = `<h2>${title}</h2>${body}`;
    $('#modalBackdrop').classList.add('show');

    linkLabels();

    $('#modal').querySelector('input,select')?.focus();
}

function closeModal() {
    $('#modalBackdrop').classList.remove('show');
}

$('#modalBackdrop').addEventListener('pointerdown', e => {
    if (e.target.id === 'modalBackdrop') closeModal();
});

function subjectOptions(sel = '') {
    return data.subjects.map(s =>
        `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}</option>`
    ).join('');
}

function bindPage() {
    const file = $('#importFile');
    if (file) file.addEventListener('change', importData);

    const search = $('#gradeSearch');
    if (search) search.addEventListener('input', () => {
        gradeFilterState.query = search.value;
        const start = search.selectionStart;
        render();
        const refreshed = $('#gradeSearch');
        refreshed?.focus();
        refreshed?.setSelectionRange(start, start);
    });
    const subjectFilter = $('#gradeSubjectFilter');
    if (subjectFilter) subjectFilter.addEventListener('change', () => {
        gradeFilterState.subjectId = subjectFilter.value;
        render();
    });
    const periodFilter = $('#gradePeriodFilter');
    if (periodFilter) periodFilter.addEventListener('change', () => {
        gradeFilterState.period = periodFilter.value;
        render();
    });

    const simForm = $('#simulatorForm');
    if (simForm) {
        updateSimulator();
        simForm.addEventListener('change', updateSimulator);
        simForm.addEventListener('input', updateSimulator);
        simForm.addEventListener('submit', e => { e.preventDefault(); updateSimulator(); });
    }
    linkLabels();
}

// ADICIONAR UMA LINHA DE NOTA E DOMÍNIO
function appendAssessmentScoreRow(score = {}) {
    const list = $('#scoreRows');

    if (!list) return;

    const index = list.children.length + 1;
    const row = document.createElement('div');

    row.className = 'score-entry';

    row.innerHTML = `
        <div class="field">
            <label>Domínio ${index}</label>
            <input name="scoreDomain"
                list="doms"
                required
                value="${esc(score.domain || '')}"
                placeholder="Ex.: Oralidade">
        </div>

        <div class="field">
            <label>Nota (0–20)</label>
            <input name="scoreValue"
                type="number"
                min="0"
                max="20"
                step="0.1"
                required
                value="${score.value ?? ''}"
                inputmode="decimal"
                placeholder="0–20">
        </div>

        <div class="field">
            <label>Peso (%)</label>
            <input name="scoreWeight" type="number" min="1" max="100" step="1" required value="${score.weight ?? 100}" aria-label="Peso desta nota">
        </div>

        <button type="button"
            class="btn danger remove-score"
            data-remove-score
            aria-label="Remover nota ${index}">
            Remover
        </button>
    `;

    list.append(row);

    linkLabels();
}

function refreshAssessmentScoreLabels() {
    document.querySelectorAll('#scoreRows .score-entry').forEach((row, i) => {
        const label = row.querySelector('.field label');
        const button = row.querySelector('[data-remove-score]');

        if (label) label.textContent = `Domínio ${i + 1}`;

        if (button) button.setAttribute('aria-label', `Remover nota ${i + 1}`);
    });
}

// Adiciona um novo par de campos para configurar um domínio e o respetivo peso.
function appendSubjectDomainRow(name = '', weight = '') {
    const rows = $('#subjectDomainRows');
    if (!rows) return;

    const nameInput = document.createElement('input');
    nameInput.name = 'dn';
    nameInput.setAttribute('aria-label', 'Nome do domínio');
    nameInput.placeholder = 'Nome do domínio';
    nameInput.value = name;

    const weightInput = document.createElement('input');
    weightInput.name = 'dw';
    weightInput.type = 'number';
    weightInput.min = '1';
    weightInput.max = '100';
    weightInput.step = '1';
    weightInput.setAttribute('aria-label', 'Peso em percentagem');
    weightInput.placeholder = 'Peso (%)';
    weightInput.value = weight;

    rows.append(nameInput, weightInput);
    linkLabels();
}

function action(a, id) {

    // ADICIONAR OU EDITAR DISCIPLINA
    if (a === 'add-subject' || a === 'edit-subject') {
        let s = data.subjects.find(x => x.id === id) || {};

        modal(
            a === 'add-subject' ? 'Adicionar disciplina' : 'Editar disciplina',

            `<form id="subjectForm">
                <div class="form-grid">

                    <div class="field full">
                        <label>Nome da disciplina</label>
                        <input name="name" required value="${esc(s.name || '')}">
                    </div>

                    <div class="field full">
                        <label>Professor</label>
                        <input name="teacher" value="${esc(s.teacher || '')}">
                    </div>

                    <div class="field">
                        <label>Cor da disciplina</label>
                        <input name="color" type="color" value="${safeColor(s.color) || '#3d68f0'}" aria-label="Cor da disciplina">
                    </div>

                    <div class="field full">
                        <label>Domínios e peso em % (opcional)</label>
                        <div class="weights" id="subjectDomainRows">
                            ${Array.from({ length: Math.max(4, weights(s).length) }, (_, i) => {
                                const [n, w] = weights(s)[i] || ['', ''];
                                const placeholder = 'Nome do domínio';

                                return `
                                    <input name="dn"
                                        aria-label="Nome do domínio"
                                        placeholder="${placeholder}"
                                        value="${esc(n)}">

                                    <input name="dw"
                                        type="number"
                                        min="1"
                                        max="100"
                                        step="1"
                                        aria-label="Peso em percentagem"
                                        placeholder="Peso (%)"
                                        value="${w}">
                                `;
                            }).join('')}
                        </div>
                        <button type="button" class="btn add-score" id="addSubjectDomain">
                            ＋ Adicionar domínio
                        </button>
                        <small class="muted">Podes adicionar quantos domínios precisares. A soma dos pesos configurados tem de ser 100%.</small>
                    </div>
                </div>

                <div class="form-actions">
                    <button type="button" class="btn" id="cancelModal">Cancelar</button>
                    <button class="btn primary">Guardar</button>
                </div>
            </form>`
        );

        $('#cancelModal').onclick = closeModal;
        $('#addSubjectDomain').onclick = () => appendSubjectDomainRow();

        $('#subjectForm').onsubmit = e => {
            e.preventDefault();

            let fd = new FormData(e.target);
            let n = fd.get('name').trim();

            if (!n || data.subjects.some(x => x !== s && x.name.toLowerCase() === n.toLowerCase())) {
                return toast('Indica um nome que ainda não exista.');
            }

            fd.set('name', n);

            const W = fd.getAll('dn')
                .map((x, i) => [x.replace(/[;=]/g, '').trim(), fd.getAll('dw')[i]])
                .filter(x => x[0] || x[1]);

            if (W.some(x => !x[0] || !x[1])) {
                return toast('Cada domínio precisa de nome e de peso.');
            }

            const domainNames = W.map(x => x[0].toLocaleLowerCase('pt-PT'));
            if (new Set(domainNames).size !== domainNames.length) {
                return toast('Não podes repetir o nome de um domínio.');
            }

            const validWeights = W.map(x => Number(String(x[1]).replace(',', '.')));
            if (validWeights.some(x => !Number.isFinite(x) || x <= 0 || x > 100)) {
                return toast('Os pesos dos domínios têm de estar entre 1% e 100%.');
            }
            if (validWeights.length && Math.abs(validWeights.reduce((a, b) => a + b, 0) - 100) > 0.01) {
                return toast('A soma dos pesos dos domínios tem de ser 100%.');
            }

            fd.set('weights', W.map(x => `${x[0]}=${String(x[1]).replace(',', '.')}`).join('; '));
            const subjectColor = safeColor(fd.get('color')) || '';

            if (s.id) {
                Object.assign(s, {
                    name: fd.get('name'),
                    teacher: fd.get('teacher'),
                    weights: fd.get('weights'),
                    color: subjectColor
                });
            } else {
                data.subjects.push({
                    id: uid(),
                    name: fd.get('name'),
                    teacher: fd.get('teacher'),
                    weights: fd.get('weights'),
                    color: subjectColor
                });
            }

            closeModal();
            save();
        };
    }

    // ELIMINAR DISCIPLINA
    else if (a === 'delete-subject') {
        if (confirm('Eliminar esta disciplina e as avaliações associadas?')) {
            data.subjects = data.subjects.filter(s => s.id !== id);
            data.grades = data.grades.filter(g => g.subjectId !== id);
            data.tests = data.tests.filter(t => t.subjectId !== id);
            save();
        }
    }

    // ADICIONAR OU EDITAR AVALIAÇÃO COM VÁRIAS NOTAS
    else if (a === 'add-grade' || a === 'edit-grade') {
        if (!data.subjects.length) {
            toast('Adiciona primeiro uma disciplina.');
            nav('subjects');
            return;
        }

        const g = data.grades.find(x => x.id === id) || {};

        const existingScores = g.id
            ? scoreEntries(g)
            : [{ domain: '', value: '' }];

        modal(
            a === 'add-grade' ? 'Nova avaliação' : 'Editar avaliação',

            `<form id="gradeForm">
                <div class="form-grid">

                    <div class="field full">
                        <label>Nome da avaliação / módulo</label>
                        <input name="name" required value="${esc(g.name || '')}">
                    </div>

                    <div class="field">
                        <label>Disciplina</label>
                        <select name="subjectId" required>
                            ${subjectOptions(g.subjectId || data.subjects[0].id)}
                        </select>
                    </div>

                    <div class="field">
                        <label>Tipo de avaliação</label>
                        <select name="kind">
                            ${['Teste', 'Questão-aula', 'Apresentação oral', 'Ficha de trabalho', 'Trabalho de projeto', 'Participação', 'Outro'].map(x =>
                                `<option ${g.kind === x ? 'selected' : ''}>${x}</option>`
                            ).join('')}
                        </select>
                    </div>

                    ${data.mode === 'regular' ? `
                        <div class="field">
                            <label>Período</label>
                            <select name="period">
                                ${['1.º período', '2.º período', '3.º período'].map(x =>
                                    `<option ${g.period === x ? 'selected' : ''}>${x}</option>`
                                ).join('')}
                            </select>
                        </div>
                    ` : `
                        <div class="field">
                            <label>Módulo</label>
                            <input name="module"
                                required
                                value="${esc(g.module || '')}"
                                placeholder="Ex.: Módulo 1 — Introdução">
                        </div>
                    `}

                    <div class="field">
                        <label>Data</label>
                        <input name="date" type="date" value="${esc(g.date || '')}">
                    </div>

                    <div class="field full">
                        <label>Notas e domínios</label>

                        <datalist id="doms">
                            ${[...new Set(data.subjects.flatMap(x =>
                                weights(x).map(w => w[0])
                            ))].map(n => `<option value="${esc(n)}">`).join('')}
                        </datalist>

                        <div class="score-rows" id="scoreRows"></div>

                        <button type="button" class="btn add-score" id="addScore">
                            ＋ Adicionar nota
                        </button>

                        <small class="muted score-help">
                            Adiciona uma linha por domínio. Cada nota vai de 0 a 20. O peso é relativo entre notas do mesmo domínio; 100% significa peso normal.
                        </small>
                    </div>

                </div>

                <div class="form-actions">
                    <button type="button" class="btn" id="cancelModal">Cancelar</button>
                    <button class="btn primary">Guardar avaliação</button>
                </div>
            </form>`
        );

        $('#cancelModal').onclick = closeModal;

        existingScores.forEach(appendAssessmentScoreRow);

        $('#addScore').onclick = () => appendAssessmentScoreRow();

        $('#scoreRows').addEventListener('click', e => {
            const remove = e.target.closest('[data-remove-score]');

            if (!remove) return;

            if ($('#scoreRows').children.length <= 1) {
                return toast('Uma avaliação tem de ter pelo menos uma nota.');
            }

            remove.closest('.score-entry').remove();

            refreshAssessmentScoreLabels();
        });

        $('#gradeForm').onsubmit = e => {
            e.preventDefault();

            const fd = new FormData(e.target);
            const sub = data.subjects.find(s => s.id === fd.get('subjectId'));

            const W = weights(sub);
            const domains = fd.getAll('scoreDomain').map(x => String(x).trim());
            const values = fd.getAll('scoreValue');
            const scoreWeights = fd.getAll('scoreWeight');

            if (!domains.length || domains.length !== values.length || scoreWeights.length !== values.length) {
                return toast('Adiciona pelo menos uma nota.');
            }

            const previous = scoreEntries(g);

            const scores = domains.map((domain, i) => ({
                id: previous[i]?.id || uid(),
                domain,
                value: Number(values[i]),
                weight: Number(scoreWeights[i])
            }));

            for (let i = 0; i < scores.length; i++) {
                const score = scores[i];

                if (!score.domain) {
                    return toast(`Indica o domínio da nota ${i + 1}.`);
                }

                if (
                    values[i] === '' ||
                    !Number.isFinite(score.value) ||
                    score.value < 0 ||
                    score.value > 20
                ) {
                    return toast(`A nota ${i + 1} tem de estar entre 0 e 20.`);
                }
                if (!Number.isFinite(score.weight) || score.weight < 1 || score.weight > 100) {
                    return toast(`O peso da nota ${i + 1} tem de estar entre 1% e 100%.`);
                }

                if (
                    W.length &&
                    !W.some(([n]) => n.toLowerCase() === score.domain.toLowerCase())
                ) {
                    return toast(
                        `O domínio “${score.domain}” não está configurado nesta disciplina. Domínios disponíveis: ${W.map(x => x[0]).join(', ')}.`
                    );
                }
            }

            const obj = {
                id: g.id || uid(),
                name: fd.get('name').trim() || fd.get('kind'),
                subjectId: sub.id,
                subjectName: sub.name,
                kind: fd.get('kind'),
                scores,

                // Média das notas da avaliação
                value: scores.reduce((sum, score) => sum + score.value, 0) / scores.length,

                domain: scores.length === 1 ? scores[0].domain : '',
                date: fd.get('date'),
                period: fd.get('period') || g.period || '',
                module: fd.get('module') || g.module || ''
            };

            if (g.id) Object.assign(g, obj);
            else data.grades.push(obj);

            closeModal();
            save();
        };
    }

    // ELIMINAR AVALIAÇÃO
    else if (a === 'delete-grade') {
        if (confirm('Eliminar esta avaliação?')) {
            data.grades = data.grades.filter(g => g.id !== id);
            save();
        }
    }

    // ADICIONAR OU EDITAR AULA
    else if (a === 'add-slot' || a === 'edit-slot') {
        const existing = data.schedule.find(x => x.id === id) || {};
        modal(
            existing.id ? 'Editar aula' : 'Adicionar aula',
            `<form id="slotForm">
                <div class="form-grid">
                    <div class="field">
                        <label>Dia</label>
                        <select name="day">${DAYS.map(x => `<option ${existing.day === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
                    </div>
                    <div class="field">
                        <label>Disciplina</label>
                        <input name="subject" required list="subs" value="${esc(existing.subject || '')}">
                        <datalist id="subs">${data.subjects.map(s => `<option value="${esc(s.name)}">`).join('')}</datalist>
                    </div>
                    <div class="field"><label>Início</label><input name="start" type="time" required value="${esc(existing.start || '')}"></div>
                    <div class="field"><label>Fim</label><input name="end" type="time" required value="${esc(existing.end || '')}"></div>
                    <div class="field"><label>Sala (opcional)</label><input name="room" value="${esc(existing.room || '')}"></div>
                    <div class="field"><label>Professor (opcional)</label><input name="teacher" value="${esc(existing.teacher || '')}"></div>
                </div>
                <div class="form-actions"><button type="button" class="btn" id="cancelModal">Cancelar</button><button class="btn primary">Guardar aula</button></div>
            </form>`
        );
        $('#cancelModal').onclick = closeModal;
        $('#slotForm').onsubmit = e => {
            e.preventDefault();
            const o = Object.fromEntries(new FormData(e.target));
            if (o.end <= o.start) return toast('A hora de fim tem de ser depois do início.');
            const conflict = data.schedule.some(x => x.id !== existing.id && x.day === o.day && o.start < x.end && o.end > x.start);
            if (conflict) return toast('Já tens uma aula sobreposta nesse dia e horário.');
            if (existing.id) Object.assign(existing, o);
            else data.schedule.push({ ...o, id: uid() });
            closeModal();
            save();
        };
    }
    // ELIMINAR AULA
    else if (a === 'delete-slot') {
        if (confirm('Eliminar esta aula?')) {
            data.schedule = data.schedule.filter(x => x.id !== id);
            save();
        }
    }

    // NAVEGAÇÃO DO CALENDÁRIO
    else if (a === 'calendar-prev' || a === 'calendar-next') {
        agendaMonth.setMonth(agendaMonth.getMonth() + (a === 'calendar-prev' ? -1 : 1));
        selectedAgendaDate = `${agendaMonth.getFullYear()}-${String(agendaMonth.getMonth() + 1).padStart(2, '0')}-01`;
        page = 'agenda';
        render();
    }
    else if (a === 'calendar-day') {
        if (validDate(id)) selectedAgendaDate = id;
        render();
    }

    // IMPORTAR DADOS
    else if (a === 'import') {
        $('#importFile').click();
    }
    else if (a === 'restore-backup') {
        try {
            const backup = readStored(KEY + '_backup');
            if (!backup?.data) return toast('Ainda não existe uma cópia automática válida.');
            if (!confirm('Restaurar a cópia anterior? Os dados atuais serão substituídos.')) return;
            const current = JSON.stringify(data);
            localStorage.setItem(KEY + '_backup', current);
            data = backup.data;
            if (!save({ backup: false })) return;
            toast('Cópia de segurança restaurada.');
        } catch (error) {
            toast('Não foi possível restaurar a cópia automática.');
        }
    }
    else if (a === 'export-csv') {
        exportGradesCSV();
    }

    // GUARDAR DEFINIÇÕES
    else if (a === 'save-settings') {
        const sy = $('#setSchoolYear').value.trim();
        const next = {
            mode: $('#setMode').value,
            year: $('#setYear').value,
            course: $('#setCourse').value.trim(),
            preferences: { ...(data.preferences || {}), theme: $('#setTheme').value }
        };

        if (!/^\d{4}\/\d{4}$/.test(sy)) return toast('O ano letivo não tem um formato válido.');
        if (sy !== data.schoolYear) {
            data.archive[data.schoolYear] = makeSnapshot(data);
            const archived = data.archive[sy];
            delete data.archive[sy];
            if (archived) {
                data.mode = archived.mode || next.mode;
                data.year = archived.year || next.year;
                data.course = archived.course || '';
                Object.assign(data, parts(archived));
                Object.assign(next, { mode: data.mode, year: data.year, course: data.course });
            } else {
                Object.assign(data, emptyParts());
            }
            data.schoolYear = sy;
        }

        Object.assign(data, next);
        if (!save()) return;
        applyTheme();
        toast('Definições guardadas.');
    }

    // ADICIONAR OU EDITAR AVALIAÇÃO NA AGENDA
    else if (a === 'add-test' || a === 'edit-test') {
        const t = data.tests.find(x => x.id === id) || {};

        if (!data.subjects.length) {
            toast('Adiciona primeiro uma disciplina.');
            nav('subjects');
            return;
        }

        modal(
            t.id ? 'Editar marcação' : 'Marcar avaliação',

            `<form id="testForm">
                <div class="form-grid">

                    <div class="field">
                        <label>Disciplina</label>
                        <select name="subjectId">
                            ${subjectOptions(t.subjectId)}
                        </select>
                    </div>

                    <div class="field">
                        <label>Tipo</label>
                        <select name="kind">
                            ${['Teste', 'Questão-aula', 'Apresentação oral', 'Ficha de trabalho', 'Trabalho de projeto', 'Outro'].map(k =>
                                `<option ${t.kind === k ? 'selected' : ''}>${k}</option>`
                            ).join('')}
                        </select>
                    </div>

                    <div class="field">
                        <label>Data</label>
                        <input name="date"
                            type="date"
                            required
                            min="${t.id ? '' : today()}"
                            value="${t.date || ''}">
                    </div>

                    <div class="field">
                        <label>Matéria (opcional)</label>
                        <input name="note"
                            placeholder="Ex.: capítulos 1 a 3"
                            value="${esc(t.note || '')}">
                    </div>
                </div>

                <div class="form-actions">
                    <button type="button" class="btn" id="cancelModal">Cancelar</button>
                    <button class="btn primary">Guardar</button>
                </div>
            </form>`
        );

        $('#cancelModal').onclick = closeModal;

        $('#testForm').onsubmit = e => {
            e.preventDefault();

            const o = Object.fromEntries(new FormData(e.target));

            if (t.id) Object.assign(t, o);
            else data.tests.push({
                id: uid(),
                ...o
            });

            closeModal();
            save();
        };
    }

    // ELIMINAR MARCAÇÃO
    else if (a === 'delete-test') {
        if (confirm('Eliminar da agenda?')) {
            data.tests = data.tests.filter(t => t.id !== id);
            save();
        }
    }

    // ADICIONAR LEMBRETE AO CALENDÁRIO
    else if (a === 'remind') {
        remind(data.tests.find(t => t.id === id));
    }

    // EXPORTAR DADOS
    else if (a === 'export') {
        let blob = new Blob(
            [JSON.stringify(data, null, 2)],
            { type: 'application/json' }
        );

        let url = URL.createObjectURL(blob);
        let x = document.createElement('a');

        x.href = url;
        x.download = `classio-dados-${new Date().toISOString().slice(0, 10)}.json`;

        x.click();

        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    // REINICIAR A PLATAFORMA
    else if (a === 'reset') {
        if (confirm('Apagar todos os dados deste dispositivo? Não há volta atrás.')) {
            resetAll();
        }
    }
}

// IMPORTAR DADOS
function importData(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
        toast('O ficheiro é demasiado grande. O limite de importação é 5 MB.');
        e.target.value = '';
        return;
    }
    const reader = new FileReader();
    reader.onerror = () => {
        toast('Não foi possível ler o ficheiro selecionado.');
        e.target.value = '';
    };
    reader.onload = () => {
        try {
            const parsed = JSON.parse(String(reader.result || ''));
            const imported = clean(parsed);
            if (!imported) throw new Error('Invalid Classio file');
            if (!confirm(`Importar ${imported.subjects.length} disciplinas e ${imported.grades.length} avaliações? Esta ação substitui os dados atuais.`)) return;
            data = { ...imported, owner: '', schemaVersion: SCHEMA_VERSION };
            if (save()) toast('Dados importados e validados com sucesso.');
        } catch (error) {
            toast('O ficheiro não é uma cópia JSON válida da Classio ou contém dados inválidos.');
        } finally {
            e.target.value = '';
        }
    };
    reader.readAsText(file);
}

function exportGradesCSV() {
    const rows = [['Disciplina', 'Avaliação', 'Tipo', 'Data', 'Período/Módulo', 'Domínio', 'Nota', 'Peso (%)']];
    for (const g of data.grades) {
        for (const score of scoreEntries(g)) {
            rows.push([subName(g), g.name || '', g.kind || '', g.date || '', g.period || g.module || '', score.domain || '', String(score.value).replace('.', ','), String(score.weight || 100)]);
        }
    }
    const csv = '\uFEFF' + rows.map(row => row.map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `classio-avaliacoes-${today()}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// NAVEGAÇÃO
const NAV = [
    ['home', 'Início', 'M3 11 12 4l9 7M5 10v10h14V10', 'Início'],
    ['subjects', 'Disciplinas', 'M5 4h14v16H7a2 2 0 0 1-2-2V4zM5 18a2 2 0 0 1 2-2h12', 'Discip.'],
    ['grades', 'Avaliações', 'm12 3 2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-3-5.3 3 1.1-6-4.4-4.2 6-.8z', 'Notas'],
    ['schedule', 'Horário', 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0', 'Horário'],
    ['agenda', 'Agenda', 'M4 6h16v14H4zM8 3v5M16 3v5M4 11h16', 'Agenda'],
    ['stats', 'Estatísticas', 'M4 19V5M4 19h17M8 15l3-4 3 2 5-7', 'Stats'],
    ['settings', 'Definições', 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6', 'Def.']
];

for (const el of [$('#sideNav'), $('#mobileNav')]) {
    el.innerHTML = NAV.map(([p, n, d, short]) =>
        `<button type="button"
            data-page="${p}"
            aria-label="${n}"
            title="${n}">
            <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="${d}"/>
            </svg>
            <span>${el.id === 'mobileNav' ? short : n}</span>
        </button>`
    ).join('');
}

// Gera anos letivos a partir do calendário atual, sem depender de uma lista fixa no HTML.
function populateSchoolYears() {
    const currentYear = new Date().getFullYear();
    const academicStart = new Date().getMonth() >= 7 ? currentYear : currentYear - 1;
    const setup = $('#setupSchoolYear');
    if (setup) {
        setup.innerHTML = Array.from({ length: 7 }, (_, i) => academicStart - 1 + i)
            .map(start => `<option ${start === academicStart ? 'selected' : ''}>${start}/${start + 1}</option>`).join('');
    }
}
populateSchoolYears();

// SERVICE WORKER
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => { });
}

// INICIAR CLASSIO
init();