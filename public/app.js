const API_BASE = '';

let currentPhilosopher = 'nietzsche';
let chatHistory = [];
let isTyping = false;

// ===== 初始化 =====
document.addEventListener('DOMContentLoaded', () => {
  const params = new URLSearchParams(window.location.search);
  const pid = params.get('id') || 'nietzsche';
  currentPhilosopher = pid;

  const saved = localStorage.getItem(`chat_${currentPhilosopher}`);
  if (saved && document.getElementById('messages')) {
    const msgs = JSON.parse(saved);
    msgs.forEach(m => appendMessage(m.role, m.content, m.citations, m.profileSnapshot));
    chatHistory = msgs.filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => ({ role: m.role, content: m.content }));
  }

  const input = document.getElementById('messageInput');
  if (input) {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 120) + 'px';
    });
  }
});

// ===== 发送消息 =====
async function sendMessage() {
  const input = document.getElementById('messageInput');
  const btn = document.getElementById('sendBtn');
  const text = input.value.trim();
  if (!text || isTyping) return;

  appendMessage('user', text);
  chatHistory.push({ role: 'user', content: text });
  input.value = '';
  input.style.height = 'auto';

  isTyping = true;
  btn.disabled = true;
  const typingId = showTyping();

  try {
    const res = await fetch(`${API_BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: text,
        philosopherId: currentPhilosopher,
        history: chatHistory.slice(0, -1)
      })
    });

    removeTyping(typingId);

    if (!res.ok) {
      const err = await res.json();
      appendMessage('system', `⚠️ 对话中断：${err.error || '未知错误'}${err.detail ? '\n' + err.detail : ''}`);
      return;
    }

    const data = await res.json();
    appendMessage('system', data.reply, data.citations, data.profileSnapshot);
    chatHistory.push({ role: 'assistant', content: data.reply });
    saveChat();

  } catch (err) {
    removeTyping(typingId);
    appendMessage('system', `⚠️ 网络错误：${err.message}`);
  } finally {
    isTyping = false;
    btn.disabled = false;
    input.focus();
  }
}

// ===== 消息渲染 =====
function mdToHtml(text) {
  // 处理粗体 **text**
  text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  // 处理斜体 *text*
  text = text.replace(/\*([^\*]+)\*/g, '<em>$1</em>');
  // 处理代码 `text`
  text = text.replace(/`(.+?)`/g, '<code>$1</code>');
  // 处理换行：双换行 → 段落分隔
  const paragraphs = text.split('\n\n').map(p => p.trim()).filter(p => p);
  return paragraphs.map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
}

function appendMessage(role, content, citations = null, profileSnapshot = null) {
  const container = document.getElementById('messages');
  if (!container) return;

  const div = document.createElement('div');
  div.className = `msg ${role === 'user' ? 'user-msg' : 'system-msg'}`;

  const info = window.PHILOSOPHER_INFO?.[currentPhilosopher];
  const avatar = role === 'user' ? '你' : (info?.avatar || '⚡');

  let html = `<div class="msg-avatar">${avatar}</div>`;

  // 概念标签（仅系统消息）
  let conceptTags = '';
  if (role === 'system' && profileSnapshot) {
    const mastered = profileSnapshot.masteredConcepts || [];
    const familiar = profileSnapshot.familiarConcepts || [];
    if (mastered.length || familiar.length) {
      conceptTags = '<div style="margin-bottom:6px;display:flex;flex-wrap:wrap;gap:4px;">';
      mastered.forEach(c => {
        conceptTags += `<span class="concept-badge mastered">✓ ${c}</span>`;
      });
      familiar.forEach(c => {
        conceptTags += `<span class="concept-badge familiar">~ ${c}</span>`;
      });
      conceptTags += '</div>';
    }
  }

  // 对系统消息启用 markdown 渲染；用户消息保持纯文本
  const bodyHtml = role === 'system' ? mdToHtml(content) : escapeHtml(content);
  html += `<div class="msg-content">${conceptTags}${bodyHtml}</div>`;

  if (citations && citations.length > 0) {
    html += `
      <div class="msg-citations">
        <div class="cite-label">📖 参考文本</div>
        ${citations.map(c => `
          <div class="cite-item">
            <span class="cite-source">${escapeHtml(c.source)}</span>
            ${escapeHtml(c.text)}
          </div>
        `).join('')}
      </div>
    `;
  }

  div.innerHTML = html;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

function showTyping() {
  const container = document.getElementById('messages');
  const id = 'typing-' + Date.now();
  const info = window.PHILOSOPHER_INFO?.[currentPhilosopher];
  const avatar = info?.avatar || '⚡';
  const div = document.createElement('div');
  div.id = id;
  div.className = 'msg system-msg';
  div.innerHTML = `
    <div class="msg-avatar">${avatar}</div>
    <div class="msg-content typing-indicator">
      <span></span><span></span><span></span>
    </div>
  `;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
  return id;
}

function removeTyping(id) {
  const el = document.getElementById(id);
  if (el) el.remove();
}

function saveChat() {
  const msgs = Array.from(document.querySelectorAll('.msg')).map(el => {
    const isUser = el.classList.contains('user-msg');
    const content = el.querySelector('.msg-content')?.textContent || '';
    const cites = Array.from(el.querySelectorAll('.cite-item')).map(c => ({
      source: c.querySelector('.cite-source')?.textContent || '',
      text: c.textContent.replace(c.querySelector('.cite-source')?.textContent || '', '').trim()
    }));
    return { role: isUser ? 'user' : 'assistant', content, citations: cites };
  });
  localStorage.setItem(`chat_${currentPhilosopher}`, JSON.stringify(msgs));
}

async function clearSession() {
  if (!confirm('确定清空本轮对话？\n\n用户画像与概念掌握度将保留。')) return;
  try {
    await fetch(`${API_BASE}/api/session/clear`, { method: 'POST' });
  } catch {}
  chatHistory = [];
  const container = document.getElementById('messages');
  const info = window.PHILOSOPHER_INFO?.[currentPhilosopher];
  const welcome = info?.welcome || '欢迎。';
  if (container) {
    const welcomeHtml = welcome.split('\n\n').map(p => `<p>${p}</p>`).join('');
    container.innerHTML = `
      <div class="msg system-msg">
        <div class="msg-content">${welcomeHtml}</div>
      </div>
    `;
  }
  localStorage.removeItem(`chat_${currentPhilosopher}`);
}

async function resetAll() {
  if (!confirm('警告：此操作将完全重置一切。\n\n对话历史、用户画像、概念掌握度、学习档案将全部清空且不可恢复。\n\n确定继续？')) return;
  try {
    await fetch(`${API_BASE}/api/session/reset`, { method: 'POST' });
  } catch {}
  chatHistory = [];
  const container = document.getElementById('messages');
  const info = window.PHILOSOPHER_INFO?.[currentPhilosopher];
  const welcome = info?.resetWelcome || info?.welcome || '欢迎。一切已重置。我们从零开始。';
  if (container) {
    const welcomeHtml = welcome.split('\n\n').map(p => `<p>${p}</p>`).join('');
    container.innerHTML = `
      <div class="msg system-msg">
        <div class="msg-content">${welcomeHtml}</div>
      </div>
    `;
  }
  localStorage.removeItem(`chat_${currentPhilosopher}`);
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
