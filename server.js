const express = require('express');
const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');

const app = express();
const PORT = process.env.PORT || 3000;
// Render provides /opt/render for persistent disk
const DB_DIR = process.env.RENDER ? '/opt/render' : path.join(__dirname, 'db');
if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
const DB_PATH = path.join(DB_DIR, 'tracker.db');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ========== Database ==========
let db;
async function initDB() {
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    const buf = fs.readFileSync(DB_PATH);
    db = new SQL.Database(buf);
  } else {
    db = new SQL.Database();
  }

  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA foreign_keys = ON');

  // Create tables
  db.run(`
    CREATE TABLE IF NOT EXISTS members (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      accent TEXT NOT NULL,
      display_order INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rounds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      is_active INTEGER DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      round_id INTEGER NOT NULL REFERENCES rounds(id),
      member_id INTEGER NOT NULL REFERENCES members(id),
      seq INTEGER NOT NULL,
      title TEXT DEFAULT '',
      urgency TEXT DEFAULT '重要/紧急',
      score REAL DEFAULT 0,
      status TEXT DEFAULT '未开始',
      start_time TEXT DEFAULT '',
      end_time TEXT DEFAULT '',
      duration TEXT DEFAULT '',
      node1_desc TEXT DEFAULT '',
      node1_time TEXT DEFAULT '',
      node2_desc TEXT DEFAULT '',
      node2_time TEXT DEFAULT '',
      node3_desc TEXT DEFAULT '',
      node3_time TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    );
  `);

  // Seed members
  const mc = db.exec('SELECT COUNT(*) FROM members');
  if (!mc.length || !mc[0].values.length || mc[0].values[0][0] === 0) {
    db.run('BEGIN TRANSACTION');
    db.run("INSERT INTO members VALUES (1,'芦军民','#1D4ED8','#93C5FD',1)");
    db.run("INSERT INTO members VALUES (2,'吴志华','#065F46','#6EE7B7',2)");
    db.run("INSERT INTO members VALUES (3,'陈东','#7C3AED','#C4B5FD',3)");
    db.run("INSERT INTO members VALUES (4,'周金标','#B45309','#FDE68A',4)");
    db.run("INSERT INTO members VALUES (5,'张金鑫','#9F1239','#FDA4AF',5)");
    db.run("INSERT INTO members VALUES (6,'徐嘉昊','#0E7490','#67E8F9',6)");
    db.run('COMMIT');
  }

  // First round
  const rc = db.exec('SELECT COUNT(*) FROM rounds');
  if (!rc.length || !rc[0].values.length || rc[0].values[0][0] === 0) {
    const now = new Date();
    const d = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
    db.run(`INSERT INTO rounds (name) VALUES ('${d} 第1轮')`);
    // Create 60 tasks for first round
    const roundId = db.exec('SELECT last_insert_rowid()')[0].values[0][0];
    db.run('BEGIN TRANSACTION');
    for (let mid = 1; mid <= 6; mid++) {
      for (let seq = 1; seq <= 10; seq++) {
        db.run('INSERT INTO tasks (round_id, member_id, seq) VALUES (?,?,?)', [roundId, mid, seq]);
      }
    }
    db.run('COMMIT');
  }

  saveDB();
  console.log('  Database ready:', DB_PATH);
}

function saveDB() {
  try {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_PATH, buffer);
  } catch(e) { /* ignore write errors during dev */ }
}

// Helper: run query and return objects
function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  if (params.length) stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    const row = stmt.getAsObject();
    rows.push(row);
  }
  stmt.free();
  return rows;
}

function queryOne(sql, params = []) {
  const rows = queryAll(sql, params);
  return rows[0] || null;
}

function run(sql, params = []) {
  db.run(sql, params);
}

// ========== SSE ==========
const clients = new Set();
function broadcast(data) {
  const msg = `data: ${JSON.stringify(data)}\n\n`;
  for (const client of clients) {
    try { client.write(msg); } catch (e) { clients.delete(client); }
  }
}

app.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  clients.add(res);
  req.on('close', () => clients.delete(res));
  const hb = setInterval(() => {
    try { res.write(':heartbeat\n\n'); } catch (e) { clearInterval(hb); clients.delete(res); }
  }, 30000);
});

// ========== Helpers ==========
function getActiveRound() {
  return queryOne('SELECT * FROM rounds WHERE is_active = 1 ORDER BY id DESC LIMIT 1');
}

function calcScore(urgency) {
  if (urgency === '重要/紧急') return 3;
  if (urgency === '重要/不紧急') return 2;
  if (urgency === '不重要/紧急') return 1;
  return 0;
}

function formatDuration(diffMs) {
  const totalSec = Math.floor(Math.abs(diffMs) / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
}

function formatNow() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:${String(d.getSeconds()).padStart(2,'0')}`;
}

// ========== API: Rounds ==========
app.get('/api/rounds', (req, res) => {
  res.json(queryAll('SELECT * FROM rounds ORDER BY id DESC'));
});

app.post('/api/rounds', (req, res) => {
  run('UPDATE rounds SET is_active = 0');
  run('INSERT INTO rounds (name) VALUES (?)', [req.body.name]);
  const active = getActiveRound();
  const members = queryAll('SELECT * FROM members ORDER BY display_order');
  run('BEGIN TRANSACTION');
  for (const m of members) {
    for (let seq = 1; seq <= 10; seq++) {
      db.run('INSERT INTO tasks (round_id, member_id, seq) VALUES (?,?,?)', [active.id, m.id, seq]);
    }
  }
  run('COMMIT');
  saveDB();
  broadcast({ type: 'round_created', roundId: active.id });
  res.json(active);
});

app.put('/api/rounds/:id/active', (req, res) => {
  run('UPDATE rounds SET is_active = 0');
  run('UPDATE rounds SET is_active = 1 WHERE id = ?', [req.params.id]);
  saveDB();
  broadcast({ type: 'round_switched', roundId: parseInt(req.params.id) });
  res.json({ ok: true });
});

// ========== API: Members ==========
app.get('/api/members', (req, res) => {
  res.json(queryAll('SELECT * FROM members ORDER BY display_order'));
});

// ========== API: Tasks ==========
app.get('/api/tasks', (req, res) => {
  const round = getActiveRound();
  if (!round) return res.json([]);
  const roundId = req.query.round_id || round.id;
  res.json(queryAll('SELECT * FROM tasks WHERE round_id = ? ORDER BY member_id, seq', [roundId]));
});

app.put('/api/tasks/:id', (req, res) => {
  const { title, urgency, status } = req.body;
  const score = calcScore(urgency || '重要/紧急');
  run(`UPDATE tasks SET title=?, urgency=?, score=?, status=?, updated_at=datetime('now','localtime') WHERE id=?`,
    [title || '', urgency || '重要/紧急', score, status || '未开始', req.params.id]);
  saveDB();
  broadcast({ type: 'task_updated', taskId: parseInt(req.params.id) });
  res.json({ ok: true });
});

app.post('/api/tasks/:id/start', (req, res) => {
  const task = queryOne('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  const now = formatNow();
  run(`UPDATE tasks SET start_time=?, end_time=?, duration=?, status='进行中', updated_at=datetime('now','localtime') WHERE id=?`,
    [now, '', '', req.params.id]);
  saveDB();
  broadcast({ type: 'task_updated', taskId: parseInt(req.params.id) });
  res.json({ ok: true, message: `计时已开始: ${now}` });
});

app.post('/api/tasks/:id/finish', (req, res) => {
  const task = queryOne('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  if (!task.start_time) return res.status(400).json({ error: '请先开始计时' });

  const start = new Date(task.start_time.replace(/-/g, '/'));
  const end = new Date();
  const duration = formatDuration(end - start);
  const nowStr = formatNow();
  const score = calcScore(task.urgency);

  run(`UPDATE tasks SET end_time=?, duration=?, status='完成', score=?, updated_at=datetime('now','localtime') WHERE id=?`,
    [nowStr, duration, score, req.params.id]);
  saveDB();
  broadcast({ type: 'task_updated', taskId: parseInt(req.params.id) });
  res.json({ ok: true, message: `任务已完成！耗时: ${duration}` });
});

app.post('/api/tasks/:id/node', (req, res) => {
  const { nodeNum, description } = req.body;
  if (nodeNum < 1 || nodeNum > 3) return res.status(400).json({ error: '节点编号必须是1-3' });
  const now = formatNow();
  const cols = { 1: 'node1', 2: 'node2', 3: 'node3' };
  const c = cols[nodeNum];
  run(`UPDATE tasks SET ${c}_desc=?, ${c}_time=?, updated_at=datetime('now','localtime') WHERE id=?`,
    [description || `节点${nodeNum}`, now, req.params.id]);
  saveDB();
  broadcast({ type: 'task_updated', taskId: parseInt(req.params.id) });
  res.json({ ok: true, message: `节点${nodeNum}已记录: ${now}` });
});

app.post('/api/tasks/:id/reset', (req, res) => {
  run(`UPDATE tasks SET title='', start_time='', end_time='', duration='', status='未开始', urgency='重要/紧急', score=0,
    node1_desc='', node1_time='', node2_desc='', node2_time='', node3_desc='', node3_time='',
    updated_at=datetime('now','localtime') WHERE id=?`, [req.params.id]);
  saveDB();
  broadcast({ type: 'task_updated', taskId: parseInt(req.params.id) });
  res.json({ ok: true });
});

app.post('/api/members/:id/reset', (req, res) => {
  const round = getActiveRound();
  if (!round) return res.status(400).json({ error: '没有活跃轮次' });
  run(`UPDATE tasks SET title='', start_time='', end_time='', duration='', status='未开始', urgency='重要/紧急', score=0,
    node1_desc='', node1_time='', node2_desc='', node2_time='', node3_desc='', node3_time='',
    updated_at=datetime('now','localtime') WHERE round_id=? AND member_id=?`, [round.id, req.params.id]);
  saveDB();
  broadcast({ type: 'member_reset', memberId: parseInt(req.params.id) });
  res.json({ ok: true });
});

app.post('/api/members/:id/add-task', (req, res) => {
  const round = getActiveRound();
  if (!round) return res.status(400).json({ error: '没有活跃轮次' });
  const memberId = req.params.id;
  // 获取当前最大 seq
  const maxRow = queryOne('SELECT MAX(seq) as max_seq FROM tasks WHERE round_id=? AND member_id=?', [round.id, memberId]);
  const nextSeq = (maxRow && maxRow.max_seq) ? maxRow.max_seq + 1 : 1;
  db.run('INSERT INTO tasks (round_id, member_id, seq) VALUES (?,?,?)', [round.id, memberId, nextSeq]);
  const newTask = queryOne('SELECT * FROM tasks WHERE round_id=? AND member_id=? AND seq=?', [round.id, memberId, nextSeq]);
  saveDB();
  broadcast({ type: 'task_added', memberId: parseInt(memberId) });
  res.json(newTask);
});

app.post('/api/reset-all', (req, res) => {
  const round = getActiveRound();
  if (!round) return res.status(400).json({ error: '没有活跃轮次' });
  run(`UPDATE tasks SET title='', start_time='', end_time='', duration='', status='未开始', urgency='重要/紧急', score=0,
    node1_desc='', node1_time='', node2_desc='', node2_time='', node3_desc='', node3_time='',
    updated_at=datetime('now','localtime') WHERE round_id=?`, [round.id]);
  saveDB();
  broadcast({ type: 'all_reset' });
  res.json({ ok: true });
});

// ========== API: Stats ==========
app.get('/api/stats', (req, res) => {
  const round = getActiveRound();
  if (!round) return res.json({ ranked: [], teamTotal: 0, teamCompleted: 0, teamInProgress: 0, teamTaskCount: 0 });
  const roundId = req.query.round_id || round.id;
  const tasks = queryAll('SELECT * FROM tasks WHERE round_id = ?', [roundId]);
  const members = queryAll('SELECT * FROM members ORDER BY display_order');

  const memberStats = {};
  for (const m of members) {
    const mt = tasks.filter(t => t.member_id === m.id);
    // 只统计有事项内容的任务（没填事项的不记录）
    const filled = mt.filter(t => t.title && t.title.trim() !== '');
    const completed = filled.filter(t => t.status === '完成');
    const inProgress = filled.filter(t => t.status === '进行中');
    const uncompleted = filled.filter(t => t.status === '未开始');
    memberStats[m.id] = {
      totalScore: completed.reduce((s, t) => s + t.score, 0),
      completedCount: completed.length,
      inProgressCount: inProgress.length,
      filledCount: filled.length,
      uncompletedCount: uncompleted.length,
      completionRate: filled.length > 0 ? completed.length / filled.length : 0,
    };
  }

  const ranked = members.map(m => ({ ...m, ...memberStats[m.id] }));
  ranked.sort((a, b) => b.totalScore - a.totalScore);
  ranked.forEach((item, idx) => { item.rank = idx + 1; });

  const vals = Object.values(memberStats);
  res.json({
    ranked,
    teamTotal: vals.reduce((s, m) => s + m.totalScore, 0),
    teamCompleted: vals.reduce((s, m) => s + m.completedCount, 0),
    teamInProgress: vals.reduce((s, m) => s + m.inProgressCount, 0),
    teamFilled: vals.reduce((s, m) => s + m.filledCount, 0),
    teamUncompleted: vals.reduce((s, m) => s + m.uncompletedCount, 0),
    teamTaskCount: vals.reduce((s, m) => s + m.filledCount, 0),
  });
});

// ========== Start ==========
initDB().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n  🏆 智能任务计时跟踪系统`);
    console.log(`  📡 Server running on port ${PORT}`);
    console.log(`  📁 Database: ${DB_PATH}\n`);
  });
}).catch(err => {
  console.error('Failed to init DB:', err);
  process.exit(1);
});

// Save DB periodically
setInterval(saveDB, 10000);

// Prevent silent crashes from unhandled rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('❌ Unhandled Rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('❌ Uncaught Exception:', err);
  // Don't exit - try to keep running
});

// Graceful shutdown
process.on('SIGINT', () => { saveDB(); process.exit(0); });
process.on('SIGTERM', () => { saveDB(); process.exit(0); });
