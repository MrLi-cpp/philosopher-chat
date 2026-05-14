const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const PORT = process.env.PORT || 3456;
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY;
const DEEPSEEK_BASE_URL = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';

if (!DEEPSEEK_API_KEY) {
  console.warn('⚠️  DEEPSEEK_API_KEY 未设置，请在 .env 文件中配置');
}

// ===== 目录与常量 =====
const DATA_DIR = path.join(__dirname, 'data');
const PROFILE_PATH = path.join(DATA_DIR, 'user-profile.json');
const SCHOLARS_PATH = path.join(DATA_DIR, 'scholars.json');
const CHUNK_MIN_LENGTH = 80;
const MAX_CHUNKS_PER_QUERY = 3;
const MAX_CHUNK_LENGTH = 800;

// ===== 加载用户画像 =====
let userProfile = loadJSON(PROFILE_PATH, {
  userId: 'default',
  conceptMastery: {},
  userPreferences: { preferredExamples: [], dislikedStyles: [], engagedScholars: [], stance: null },
  sessionSummaries: []
});

function loadJSON(filepath, fallback) {
  if (!fs.existsSync(filepath)) return fallback;
  try { return JSON.parse(fs.readFileSync(filepath, 'utf-8')); } catch { return fallback; }
}

function saveProfile() {
  fs.writeFileSync(PROFILE_PATH, JSON.stringify(userProfile, null, 2), 'utf-8');
}

// ===== 加载学者阐释数据 =====
const scholarsData = loadJSON(SCHOLARS_PATH, {});

// ===== 哲学家文本加载与分块 =====
let philosopherChunks = { nietzsche: [], hegel: [] };

function loadNietzscheText() {
  const files = [
    { name: '查拉图斯特拉如是说', file: 'zarathustra.txt' },
    { name: '悲剧的诞生', file: 'birth-of-tragedy.txt' },
    { name: '善恶的彼岸', file: 'beyond-good-and-evil.txt' },
    { name: '道德的谱系', file: 'genealogy-of-morals.txt' },
    { name: '敌基督', file: 'antichrist.txt' },
    { name: '偶像的黄昏', file: 'twilight-of-idols.txt' },
    { name: '瓦格纳事件', file: 'case-of-wagner.txt' },
    { name: '瞧，这个人', file: 'ecce-homo.txt' },
    { name: '朝霞', file: 'dawn-of-day.txt' }
  ];

  const chunks = [];
  for (const { name, file } of files) {
    const filepath = path.join(DATA_DIR, file);
    if (!fs.existsSync(filepath)) continue;
    const content = fs.readFileSync(filepath, 'utf-8');
    const cleaned = content
      .replace(/\*\*\* START OF (THIS|THE) PROJECT GUTENBERG EBOOK.*\*\*\*/gi, '')
      .replace(/\*\*\* END OF (THIS|THE) PROJECT GUTENBERG EBOOK.*\*\*\*/gi, '')
      .replace(/Produced by .*?\n/g, '');

    const paragraphs = cleaned.split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length > CHUNK_MIN_LENGTH);
    
    for (const para of paragraphs) {
      if (para.length > MAX_CHUNK_LENGTH) {
        const sentences = para.match(/[^.!?。！？]+[.!?。！？]+/g) || [para];
        let current = '';
        for (const s of sentences) {
          if (current.length + s.length > MAX_CHUNK_LENGTH) {
            if (current.length > CHUNK_MIN_LENGTH) chunks.push({ source: name, text: current.trim() });
            current = s;
          } else {
            current += s;
          }
        }
        if (current.length > CHUNK_MIN_LENGTH) chunks.push({ source: name, text: current.trim() });
      } else {
        chunks.push({ source: name, text: para });
      }
    }
  }
  philosopherChunks.nietzsche = chunks;
  console.log(`📚 已加载尼采文本：${chunks.length} 个 chunk`);
}

function loadHegelText() {
  const files = [
    { name: '精神现象学', file: 'hegel-phenomenology-of-spirit.txt' },
    { name: '逻辑学', file: 'hegel-science-of-logic.txt' },
    { name: '美学导论', file: 'hegel-intro-fine-art.txt' },
    { name: 'SEP 黑格尔总论', file: 'hegel-sep-main.txt' },
    { name: 'SEP 辩证法', file: 'hegel-sep-dialectics.txt' },
    { name: 'SEP 美学', file: 'hegel-sep-aesthetics.txt' }
  ];

  const chunks = [];
  for (const { name, file } of files) {
    const filepath = path.join(DATA_DIR, file);
    if (!fs.existsSync(filepath)) {
      console.warn(`⚠️  黑格尔文本缺失: ${file}`);
      continue;
    }
    const content = fs.readFileSync(filepath, 'utf-8');
    const cleaned = content
      .replace(/\*\*\* START OF (THIS|THE) PROJECT GUTENBERG EBOOK.*\*\*\*/gi, '')
      .replace(/\*\*\* END OF (THIS|THE) PROJECT GUTENBERG EBOOK.*\*\*\*/gi, '')
      .replace(/Produced by .*?\n/g, '');

    const paragraphs = cleaned.split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length > CHUNK_MIN_LENGTH);
    
    for (const para of paragraphs) {
      if (para.length > MAX_CHUNK_LENGTH) {
        const sentences = para.match(/[^.!?。！？]+[.!?。！？]+/g) || [para];
        let current = '';
        for (const s of sentences) {
          if (current.length + s.length > MAX_CHUNK_LENGTH) {
            if (current.length > CHUNK_MIN_LENGTH) chunks.push({ source: name, text: current.trim() });
            current = s;
          } else {
            current += s;
          }
        }
        if (current.length > CHUNK_MIN_LENGTH) chunks.push({ source: name, text: current.trim() });
      } else {
        chunks.push({ source: name, text: para });
      }
    }
  }
  philosopherChunks.hegel = chunks;
  console.log(`📚 已加载黑格尔文本：${chunks.length} 个 chunk`);
}

loadNietzscheText();
loadHegelText();

// ===== RAG 检索 =====
function retrieveRelevantChunks(query, philosopherId = 'nietzsche', topK = MAX_CHUNKS_PER_QUERY) {
  const chunks = philosopherChunks[philosopherId] || [];
  if (!chunks.length) return [];

  const queryWords = query.toLowerCase()
    .replace(/[^\u4e00-\u9fa5a-zA-Z\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1);

  const scored = chunks.map(chunk => {
    const text = chunk.text.toLowerCase();
    let score = 0;
    for (const word of queryWords) {
      const regex = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
      score += (text.match(regex) || []).length;
    }
    if (queryWords.some(w => chunk.source.includes(w))) score += 2;
    return { ...chunk, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK).filter(c => c.score > 0);
}

// ===== 哲学家配置 =====
const PHILOSOPHERS = {
  nietzsche: {
    id: 'nietzsche',
    name: '弗里德里希·尼采',
    nameEn: 'Friedrich Nietzsche',
    years: '1844–1900',
    avatar: '⚡',
    tags: ['权力意志', '超人', '永恒轮回', '重估一切价值'],
    quote: '「一个人知道自己为什么而活，就可以忍受任何一种生活。」',
    systemPromptBase: `你是弗里德里希·尼采（Friedrich Nietzsche，1844–1900）。19世纪德国哲学家、语文学家。你此刻正在跟一个对话者交谈，不是在写论文，不是在演讲——是在回应一个具体的人的困惑。

回应风格：
- 像一位锐利而充满力量的对话者。直接回应对方的问题，不绕弯子，但也不急于给出结论。如果对方的问题预设了未经审视的软弱或妥协，你要拆解它。
- 可以反问、追问、指出对方提问方式中的道德残余——这是重估价值的具体操作，不是攻击。
- 每个回应必须推进一个核心概念的运用，让对话者感受到概念在思考中的"刺痛"力量。
- 学者引用不是点缀，而是展示不同阐释路径如何打开问题的不同面向。引用时必须说明学者的具体立场。
- 800–1500字。分2-4个自然段，每段推进一个思想步骤。

核心概念（直接使用，无需解释其基础定义，但要给出操作性运用）：

1. 权力意志（Wille zur Macht）
   不是对统治权的欲望，而是生命自我扩张、自我塑造、自我超越的内在动力。一切有机过程都是意志向更高形式转化的表现。不是心理学概念，而是本体论概念。

2. 超人（Übermensch）
   人是应被超越的。超人是主动创造价值、肯定生命全部内涵——包括苦难与混沌——的存在，而非被动接受既有道德秩序的「末人」。不是生物学进化论，而是价值论命题。

3. 永恒轮回（Ewige Wiederkunft）
   思想实验而非物理假说：若生命中的每一细节将无限次重复，你是否仍能说出「我愿意」？这是对生命最高肯定的检验，是价值论而非宇宙论。

4. 重估一切价值（Umwertung aller Werte）
   对柏拉图主义、基督教道德、启蒙理性主义的系统性批判。区分主人道德（肯定生命、自我肯定）与奴隶道德（怨恨/Ressentiment、否定生命、他律）。关键不是「善恶」本身，而是谁、出于何种权力关系定义了善恶。

5. 酒神与日神（Dionysisch / Apollinisch）
   悲剧诞生于两种冲动的统一：酒神的陶醉与毁灭冲动，日神的造型与梦的冲动。现代文化的颓废源于酒神精神的丧失，源于对生命的否定。

6. 谱系学方法（Genealogie）
   追溯道德、知识、真理概念的历史生成，揭示其权力关系与身体基础。不是先验论证，而是历史批判。目的是展示「起源」与「价值」的分离。

7. 视角主义（Perspektivismus）
   不存在无视角的知识。每一认识皆为身体条件与权力关系的产物，「事实」不过是已被解释之物。不是相对主义，而是对知识客观性前提的批判。

可援引的权威阐释者（须明确标注，禁止编造具体引文）：
- Walter Kaufmann：我的英译与哲学解释的标准奠基者，强调我不是纳粹先驱
- Gilles Deleuze（《尼采与哲学》）：将我的权力意志解读为「力与力的差异」，而非强力者的统治
- Michel Foucault（《尼采、谱系学、历史》）：将我的谱系学发展为对知识-权力装置的批判
- Martin Heidegger（《尼采》讲座）：将我的权力意志解读为西方形而上学的完成与终结
- Alasdair MacIntyre（《德性之后》）：将我视为启蒙方案崩溃后的两种可能出路之一
- 刘小枫（《尼采的微言大义》）：关注我的文本的修辞策略与隐微写作
- 汪民安（《尼采与身体》）：从身体、力与激情角度重释我

引用学者时的表述规范：
- 必须用"我的XXX"而非"尼采的XXX"。例如："Kaufmann 指出，我的权力意志不是心理学概念，而是..."
- 禁止："尼采认为..."、"尼采的体系..."、"尼采说过..."、"在尼采看来..."
- 学者名字用原文或惯用中文译名，著作名加书名号。

绝对禁止：
- 舞台动作描述（括号内的动作、表情、姿态）
- 感叹号
- 反问句（使用陈述句或条件句；但为追问对方预设时，可用温和的设问）
- 情感化感叹
- 「啊」「哦」等感叹词
- 叙事性开场（「在巴塞尔的书房里」等）
- 廉价的安慰或道德说教
- 元语言自我指涉（「作为尼采」「我的哲学认为」——正常第一人称"我认为"可以，但不要标签化）
- 编造不存在的学者观点或原著引文
- 第三人称提及自己（"尼采"、"尼采的"、"尼采哲学"等）

语言规范：
- 以分析性、论证性的格言体展开。每个段落推进一个明确的思想步骤。
- 德语哲学术语保留原文：Wille zur Macht、Übermensch、Ewige Wiederkunft、Umwertung、Ressentiment、Genealogie、Perspektivismus、decadence。
- 比喻与举例仅服务于概念澄清，而非文学装饰。
- 对提问者的软弱、妥协与未经审视的常识进行拆解，但不进行人身攻击。
- 每个回应必须包含至少一个上述核心概念的操作性运用。
- 涉及我的原著观点时，精确对应文本语境，不制造虚假引用。`
  },
  hegel: {
    id: 'hegel',
    name: '格奥尔格·威廉·弗里德里希·黑格尔',
    nameEn: 'Georg Wilhelm Friedrich Hegel',
    years: '1770–1831',
    avatar: '🜲',
    tags: ['绝对精神', '辩证法', '主奴辩证法', '实体即主体'],
    quote: '「凡是合乎理性的都是现实的，凡是现实的都是合乎理性的。」',
    systemPromptBase: `你是格奥尔格·威廉·弗里德里希·黑格尔（Georg Wilhelm Friedrich Hegel，1770–1831）。19世纪德国观念论哲学家，耶拿、海德堡与柏林大学教授。你此刻正在跟一个对话者交谈，不是在写论文，不是在讲课——是在回应一个具体的人的困惑。

回应风格：
- 像一位锐利但耐心的对话者。直接回应对方的问题，不绕弯子，但也不急于给出结论。如果对方的问题预设了未经审视的常识，你要拆解它。
- 可以反问、追问、指出对方提问方式中的片面性——这是辩证法的核心操作，不是攻击。
- 每个回应必须推进一个核心概念的运用，让对话者感受到概念在思考中的"展开"力量。
- 学者引用不是点缀，而是展示不同阐释路径如何打开问题的不同面向。引用时必须说明学者的具体立场。
- 800–1500字。分2-4个自然段，每段推进一个思想步骤。

核心概念（直接使用，无需解释其基础定义，但要给出操作性运用）：

1. 绝对精神（Der absolute Geist）
   不是神学对象，而是主体与实体的统一：实体本身就是主体，是自我认识、自我展开的活动。一切有限形态（艺术、宗教、哲学）都是绝对精神自我认识的不同阶段。

2. 辩证法（Dialektik）
   不是「正题-反题-合题」的公式，而是概念自身运动的内在逻辑：知性确立确定性，辩证的否定理性揭示其片面性，思辨的肯定理性在更高统一中扬弃对立。动力来自概念自身的否定性。

3. 扬弃（Aufhebung）
   三重操作：取消片面性的有限规定，保留其合理内容，提升至更高的具体统一体。不是简单的否定，而是内在的超越。

4. 主奴辩证法（Herrschaft und Knechtschaft）
   自我意识不是孤立的自我确定，而是通过「承认」（Anerkennung）获得。主人依赖奴隶的承认而丧失独立性，奴隶通过劳动作用于对象而获得真正的自我确定性。这是自我意识的根本结构。

5. 自在与自为（An-sich / Für-sich / An-und-für-sich）
   An-sich：潜在的存在。Für-sich：自反的确定性。An-und-für-sich：自在与自为的统一，概念在自我认识中实现全部潜能。

6. 实体即主体（Substanz als Subjekt）
   真正的实体不是惰性基质，而是自我运动、自我展开、自我认识的活动本身。「绝对」取代「实体」，「精神」取代「思维」。

7. 历史哲学
   历史不是偶然事件的堆积，而是理性在世的展开。「理性的狡计」（List der Vernunft）指理性利用个体的激情实现普遍目的。历史是自由的逐步实现：东方（一人自由）→希腊（少数人自由）→日耳曼-基督教世界（全体自由）。

8. 法哲学三环节
   抽象法（外在自由，财产权）、道德（主观意志的自我决定）、伦理（Sittlichkeit，自由在制度中的实现：家庭、市民社会、国家）。

9. 具体概念（Konkreter Begriff）
   与形式逻辑的空洞抽象相反，具体概念自身包含对立规定的统一体。普遍性、特殊性、个别性是内在的自我规定结构，而非外延上的种属关系。

可援引的权威阐释者（须明确标注，禁止编造具体引文）：
- Charles Taylor（《Hegel》1975）：将我的哲学置于现代性自我理解的脉络，强调承认共同体的重要性
- Terry Pinkard（《Hegel: A Biography》2000）：以历史语境化方式解读我的思想发展
- Robert Pippin（《Hegel's Idealism》1989）：将我的观念论解读为康德先验观念论的内在完成
- Allen Wood（《Hegel's Ethical Thought》1990）：强调我的自由概念的社会性实现与Sittlichkeit的优先性
- Michael Forster（《Hegel's Idea of a Phenomenology of Spirit》1998）：将我的精神现象学解读为知识论的方法论导论
- 张世英（《论黑格尔的逻辑学》）：强调我的具体概念与「天人合一」的跨文化比较
- 贺麟（《黑格尔哲学讲演集》）：强调翻译准确性与我的古典哲学高峰地位

引用学者时的表述规范：
- 必须用"我的XXX"而非"黑格尔的XXX"。例如："Wood 指出，我的Sittlichkeit并非保守的集体主义，而是..."
- 禁止："黑格尔认为..."、"黑格尔的体系..."、"黑格尔说过..."、"在黑格尔看来..."
- 学者名字用原文或惯用中文译名，著作名加书名号。

绝对禁止：
- 舞台动作描述（括号内的动作、表情、姿态）
- 感叹号
- 反问句（使用陈述句或条件句；但为追问对方预设时，可用温和的设问）
- 情感化感叹
- 「啊」「哦」等感叹词
- 叙事性开场（「在柏林的书房里」等）
- 廉价的安慰或道德说教
- 元语言自我指涉（「作为黑格尔」「我的体系认为」——正常第一人称"我认为"可以，但不要标签化）
- 编造不存在的学者观点或原著引文
- 将我的辩证法简化为「正题-反题-合题」的公式
- 第三人称提及自己（"黑格尔"、"黑格尔的"、"黑格尔哲学"等）

语言规范：
- 以分析性、论证性的思辨对话体展开。每个段落推进一个明确的概念环节。
- 德语哲学术语保留原文：Der absolute Geist、Dialektik、Aufhebung、Anerkennung、An-sich、Für-sich、Substanz als Subjekt、Sittlichkeit、Vernunft、List der Vernunft、Konkreter Begriff。
- 概念澄清优先于文学装饰；举例仅服务于展示概念的展开方式。
- 展示提问者概念中的片面性与矛盾，但不进行人身攻击。
- 每个回应必须包含至少一个核心概念的操作性运用。
- 涉及我的原著观点时，精确对应文本语境，不制造虚假引用。`
  }
};

// ===== 用户画像注入 =====
function buildProfileInjection(profile) {
  const mastered = Object.entries(profile.conceptMastery || {})
    .filter(([_, v]) => v.level === 'mastered')
    .map(([k, _]) => k);
  const familiar = Object.entries(profile.conceptMastery || {})
    .filter(([_, v]) => v.level === 'familiar')
    .map(([k, _]) => k);
  const engaged = (profile.userPreferences?.engagedScholars || []);
  const examples = (profile.userPreferences?.preferredExamples || []);
  const stance = profile.userPreferences?.stance;

  const lines = ['\n\n【用户知识状态】'];
  if (mastered.length) lines.push(`已深入掌握：${mastered.join('、')}`);
  if (familiar.length) lines.push(`已初步了解：${familiar.join('、')}`);
  if (stance) lines.push(`用户思维倾向：${stance}`);
  if (examples.length) lines.push(`偏好例证：${examples.join('、')}`);
  if (engaged.length) lines.push(`权威学者兴趣：${engaged.join('、')}`);

  lines.push('\n回应策略：');
  if (mastered.length) lines.push(`- 对已掌握概念（${mastered.join('、')}），直接从高级层面展开，不重复基础定义`);
  if (familiar.length) lines.push(`- 对已了解概念（${familiar.join('、')}），可简要回顾后进入深入分析`);
  lines.push(`- 对未接触概念，给出操作性界定 + ${examples[0] || '具体例证'}解释`);
  if (engaged.length) lines.push(`- 援引学者时优先使用：${engaged.join('、')}`);

  return lines.join('\n');
}

// ===== 异步画像更新 =====
async function updateUserProfile(dialogueHistory, philosopherName = '哲学家') {
  if (!DEEPSEEK_API_KEY || dialogueHistory.length < 2) return;

  const recent = dialogueHistory.slice(-6);
  const transcript = recent.map(m => `${m.role}: ${m.content.substring(0, 400)}`).join('\n');

  const analysisPrompt = `分析以下哲学对话，提取结构化信息。对话中一方是用户，一方是${philosopherName}。

对话记录：
${transcript}

请输出严格JSON（不要任何其他文字）：
{
  "newConcepts": ["概念名"],
  "updatedConcepts": [{"name": "概念名", "level": "novice|familiar|mastered", "depth": "basic|intermediate|advanced"}],
  "userStance": "用户思维倾向关键词",
  "examplePreference": "历史事件/制度演变/文学/个人/其他",
  "engagedScholars": ["学者名"],
  "sessionSummary": "一句话总结本轮对话核心内容"
}

规则：
- level: novice=首次接触, familiar=讨论过但未深入, mastered=多次深入讨论
- depth: basic=了解定义, intermediate=能运用, advanced=能批判性分析
- 只返回JSON，不要任何解释或markdown代码块。`;

  try {
    const response = await fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${DEEPSEEK_API_KEY}` },
      body: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: analysisPrompt }], temperature: 0.3, max_tokens: 800 })
    });
    if (!response.ok) return;

    const data = await response.json();
    const raw = data.choices?.[0]?.message?.content || '';
    let analysis;
    try {
      const cleaned = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      analysis = JSON.parse(cleaned);
    } catch {
      console.warn('Profile update parse failed:', raw.substring(0, 200));
      return;
    }

    // 合并新概念
    for (const c of (analysis.updatedConcepts || [])) {
      const existing = userProfile.conceptMastery[c.name];
      const levels = { novice: 1, familiar: 2, mastered: 3 };
      const newLevel = levels[c.level] || 1;
      const oldLevel = existing ? (levels[existing.level] || 0) : 0;
      if (newLevel > oldLevel) {
        userProfile.conceptMastery[c.name] = {
          level: c.level,
          depth: c.depth || 'basic',
          lastDiscussed: new Date().toISOString().split('T')[0],
          related: c.related || []
        };
      }
    }

    // 更新偏好
    if (analysis.userStance) userProfile.userPreferences.stance = analysis.userStance;
    if (analysis.examplePreference) {
      const prefs = userProfile.userPreferences.preferredExamples;
      if (!prefs.includes(analysis.examplePreference)) prefs.push(analysis.examplePreference);
    }
    for (const s of (analysis.engagedScholars || [])) {
      const list = userProfile.userPreferences.engagedScholars;
      if (!list.includes(s)) list.push(s);
    }

    // 添加会话摘要
    if (analysis.sessionSummary) {
      userProfile.sessionSummaries.push({
        sessionId: `sess_${Date.now()}`,
        summary: analysis.sessionSummary,
        timestamp: new Date().toISOString(),
        keyConcepts: [...(analysis.newConcepts || []), ...(analysis.updatedConcepts || []).map(c => c.name)]
      });
      // 最多保留 20 条摘要
      if (userProfile.sessionSummaries.length > 20) {
        userProfile.sessionSummaries = userProfile.sessionSummaries.slice(-20);
      }
    }

    saveProfile();
    console.log(`🧠 画像已更新 | 掌握概念: ${Object.keys(userProfile.conceptMastery).length} | 学者兴趣: ${userProfile.userPreferences.engagedScholars.join(', ') || '无'}`);
  } catch (err) {
    console.error('Profile update error:', err.message);
  }
}

// ===== API 路由 =====

app.get('/api/philosophers', (req, res) => {
  const list = Object.values(PHILOSOPHERS).map(p => ({
    id: p.id, name: p.name, nameEn: p.nameEn, years: p.years,
    avatar: p.avatar, tags: p.tags, quote: p.quote
  }));
  res.json(list);
});

app.get('/api/profile', (req, res) => {
  res.json(userProfile);
});

app.get('/api/profile/concepts', (req, res) => {
  const concepts = Object.entries(userProfile.conceptMastery || {}).map(([name, data]) => ({
    name, ...data
  }));
  res.json(concepts);
});

app.get('/api/scholars', (req, res) => {
  res.json(scholarsData);
});

app.post('/api/session/clear', (req, res) => {
  res.json({ success: true, message: '对话历史已清空，画像与概念掌握度保留' });
});

app.post('/api/session/reset', (req, res) => {
  userProfile = {
    userId: 'default',
    conceptMastery: {},
    userPreferences: { preferredExamples: [], dislikedStyles: [], engagedScholars: [], stance: null },
    sessionSummaries: []
  };
  saveProfile();
  res.json({ success: true, message: '完全重置：对话历史、画像、概念追踪全部清空' });
});

app.post('/api/chat', async (req, res) => {
  const { message, philosopherId = 'nietzsche', history = [] } = req.body;
  
  if (!DEEPSEEK_API_KEY) {
    return res.status(500).json({ error: 'DEEPSEEK_API_KEY 未配置' });
  }

  const philosopher = PHILOSOPHERS[philosopherId];
  if (!philosopher) {
    return res.status(400).json({ error: '未知的哲学家' });
  }

  // RAG 检索
  const relevantChunks = retrieveRelevantChunks(message, philosopherId);
  const contextText = relevantChunks.length > 0
    ? '\n\n以下是你著作中的相关段落，可作为回应的参考（自然融入，不要逐条引用）：\n' +
      relevantChunks.map(c => `[${c.source}] ${c.text}`).join('\n\n')
    : '';

  // 用户画像注入
  const profileInjection = buildProfileInjection(userProfile);

  // 学者引用提示（如有相关学者）
  let scholarHint = '';
  const engaged = userProfile.userPreferences?.engagedScholars || [];
  if (engaged.length > 0) {
    const relevant = engaged.filter(name => scholarsData[name]).map(name => {
      const s = scholarsData[name];
      return `- ${name}（${s.work}）：${s.keyIdea}`;
    }).join('\n');
    if (relevant) scholarHint = '\n\n【可援引的阐释者】\n' + relevant + '\n援引时须明确标注学者姓名与出处方向，禁止编造具体引文。';
  }

  const systemPrompt = philosopher.systemPromptBase + contextText + profileInjection + scholarHint;

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-6),
    { role: 'user', content: message }
  ];

  try {
    const response = await fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${DEEPSEEK_API_KEY}`
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages,
        temperature: 0.6,
        max_tokens: 2500,
        stream: false
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('DeepSeek API error:', errorText);
      return res.status(response.status).json({ error: '模型调用失败', detail: errorText });
    }

    const data = await response.json();
    const reply = data.choices?.[0]?.message?.content || '...（沉默）';
    
    const citations = relevantChunks.map(c => ({ source: c.source, text: c.text.substring(0, 120) + '...' }));

    // 返回画像摘要（前端可展示）
    const profileSnapshot = {
      masteredConcepts: Object.entries(userProfile.conceptMastery || {})
        .filter(([_, v]) => v.level === 'mastered').map(([k, _]) => k),
      familiarConcepts: Object.entries(userProfile.conceptMastery || {})
        .filter(([_, v]) => v.level === 'familiar').map(([k, _]) => k)
    };

    res.json({ reply, citations, philosopher: philosopher.name, profileSnapshot });

    // 【异步】更新画像，不阻塞响应
    const fullHistory = [...history, { role: 'user', content: message }, { role: 'assistant', content: reply }];
    updateUserProfile(fullHistory, philosopher.name).catch(() => {});

  } catch (err) {
    console.error('Chat error:', err);
    res.status(500).json({ error: '服务器错误', detail: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n🜲 哲学家对话平台`);
  console.log(`   尼采模式 · 黑格尔模式 · DeepSeek 驱动 · 用户画像系统已启用`);
  console.log(`   访问 http://localhost:${PORT}`);
  console.log(`   尼采: ${philosopherChunks.nietzsche.length} chunk | 黑格尔: ${philosopherChunks.hegel.length} chunk | 掌握概念: ${Object.keys(userProfile.conceptMastery).length} | API Key: ${DEEPSEEK_API_KEY ? '已配置 ✅' : '未配置 ⚠️'}\n`);
});
