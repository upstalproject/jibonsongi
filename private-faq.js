'use strict';
/*
  JibonSongi private-chat message automation.
  Any private message to @JibonSongiBot gets a Bangla reply that sends
  the user into the Mini App, with tap-able FAQ buttons and keyword
  matching in Bangla script, Banglish and simple English.
  FAQ scope (user, 2026-12-19): joining, searching, profile, bio and
  closely related basics only. Nothing about Stars or payment: those
  questions get one neutral line that sends the user into the app.
  Group chats are owned by group.js and are never touched here.
*/

const FAQ_TOPICS = {
  join: {
    button: '🌸 কীভাবে join করব',
    text: [
      'জীবনসঙ্গীতে join করা সহজ।',
      '',
      '১. নিচের button চেপে app খুলুন।',
      '২. আপনি পাত্র না পাত্রী, তা বেছে নিন।',
      '৩. নাম, জন্মতারিখ, জেলা আর এখন কোথায় থাকেন, এগুলো দিন।',
      '৪. শিক্ষা, পেশা আর বৈবাহিক অবস্থা দিন।',
      '৫. নিজের সম্পর্কে দুই তিন লাইন লিখুন, একটা পরিষ্কার ছবি দিন।',
      '৬. কেমন জীবনসঙ্গী চান, বয়স আর জেলা বা দেশের পছন্দ দিন।',
      '',
      'প্রায় ২ মিনিটেই ফ্রি profile তৈরি হয়ে যাবে। শুধু ১৮ বছর বা তার বেশি বয়সীদের জন্য।',
    ].join('\n'),
  },
  search: {
    button: '🔍 পাত্র পাত্রী খুঁজব কীভাবে',
    text: [
      'পাত্র পাত্রী খোঁজা app এর ভেতরেই হয়।',
      '',
      '১. App খুললে একটা করে profile card দেখবেন।',
      '২. পছন্দ হলে ❤️ button চাপুন, পছন্দ না হলে ✕ চাপুন। Card টেনে ডানে বা বামেও সরাতে পারেন।',
      '৩. আপনার পছন্দের বয়স, জেলা আর দেশ profile এ ঠিক করে রাখলে সেই অনুযায়ী profile আগে দেখানো হবে।',
      '৪. দুজন দুজনকে পছন্দ করলেই match হবে, তখন app এর ভেতরেই chat খুলবে।',
      '',
      'প্রতিদিন নতুন profile আসে, তাই মাঝে মাঝে এসে দেখে যান। তাড়াহুড়া করে ফোন নম্বর দেবেন না, আগে app এর chat এ পরিচিত হোন।',
    ].join('\n'),
  },
  profile: {
    button: '📝 profile তৈরি করব কীভাবে',
    text: [
      'ভালো profile মানেই ভালো match এর সুযোগ বেশি।',
      '',
      'যা যা লাগবে:',
      '• আসল নাম',
      '• জন্মতারিখ (১৮ বছর বা তার বেশি হতে হবে)',
      '• জেলা, এখন কোন দেশে আর কোন শহরে থাকেন',
      '• শিক্ষা, পেশা, বৈবাহিক অবস্থা',
      '• নিজের সম্পর্কে দুই তিন লাইন',
      '• একটা পরিষ্কার, হাসিমুখের ছবি',
      '• কেমন জীবনসঙ্গী চান: বয়স, জেলা, দেশের পছন্দ',
      '',
      'সব তথ্য সত্যি দিন। ছবি পরে দিলেও চলবে, তবে ছবি থাকলে মানুষ বেশি আগ্রহ দেখায়।',
    ].join('\n'),
  },
  bio: {
    button: '✍️ bio কীভাবে লিখব',
    text: [
      'Bio মানে নিজের সম্পর্কে ছোট করে লেখা। দুই তিন লাইনই যথেষ্ট।',
      '',
      'লিখুন: পরিবার কেমন, কী কাজ করেন, অবসরে কী ভালো লাগে, আর কেমন জীবনসঙ্গী চান।',
      'লিখবেন না: ফোন নম্বর, ঠিকানা, টাকার কথা, বা অন্যের নামে খারাপ কথা।',
      '',
      'উদাহরণ:',
      '"আমি ঢাকায় থাকি, পরিবারের সাথে। একটা বেসরকারি প্রতিষ্ঠানে চাকরি করি। অবসরে বই পড়া আর পরিবারের সাথে সময় কাটানো ভালো লাগে। এমন একজন জীবনসঙ্গী চাই, যিনি পরিবারকে সম্মান করেন আর শান্ত জীবন পছন্দ করেন।"',
      '',
      'নিজের ভাষায়, সহজ করে লিখলেই সবচেয়ে ভালো হয়।',
    ].join('\n'),
  },
  photo: {
    button: '📸 ছবি কেমন দেব',
    text: [
      'ছবি পরিষ্কার হলে match পাওয়ার সুযোগ বাড়ে।',
      '',
      '• সাম্প্রতিক ছবি দিন, মুখ পরিষ্কার দেখা যায় এমন',
      '• হাসিমুখের ছবি ভালো কাজ করে',
      '• একা ছবি দিন, দল বেঁধে তোলা ছবি নয়',
      '• বেশি filter বা sunglasses পরা ছবি এড়িয়ে চলুন',
      '• JPG, PNG বা WebP ছবি চলবে, সর্বোচ্চ 1.5 MB',
      '',
      'Profile তৈরির সময় ছবি না দিলেও চলবে, পরে profile থেকে যোগ করতে পারবেন।',
    ].join('\n'),
  },
  edit: {
    button: '🔧 profile বদলাব কীভাবে',
    text: [
      'Profile যেকোনো সময় বদলাতে পারবেন।',
      '',
      '১. App খুলুন।',
      '২. নিচের profile অংশে যান।',
      '৩. নাম, জেলা, শিক্ষা, পেশা, নিজের সম্পর্কে লেখা, ছবি আর পছন্দের বয়স বা জেলা বদলে save করুন।',
      '',
      'ছবি আর bio মাঝে মাঝে নতুন করে সাজালে profile টা সতেজ থাকে।',
    ].join('\n'),
  },
  chat: {
    button: '💬 match আর chat কীভাবে',
    text: [
      'দুজন দুজনকে পছন্দ করলেই match হয়।',
      '',
      '১. Profile card এ ❤️ চাপলে আপনার আগ্রহ যাবে।',
      '২. তিনিও আপনাকে পছন্দ করলে match হবে।',
      '৩. তখন app এর Match অংশ থেকে chat করে পরিচিত হতে পারবেন।',
      '',
      'Chat এ সম্মান রেখে কথা বলুন। ফোন নম্বর বা টাকার কথা কেউ চাইলে সাবধান হোন, প্রয়োজনে report করুন।',
    ].join('\n'),
  },
  privacy: {
    button: '🔒 গোপনীয়তা ও নিরাপত্তা',
    text: [
      'আপনার ফোন নম্বর এখানে দেখানো হয় না।',
      '',
      'নিজেকে নিরাপদ রাখতে:',
      '• ফোন নম্বর, ঠিকানা বা টাকার তথ্য chat এ দেবেন না',
      '• কেউ টাকা চাইলে দেবেন না, সাথে সাথে report করুন',
      '• প্রথম পরিচয়ে app এর chat এই কথা বলুন',
      '• দেখা করতে হলে পরিবারকে জানিয়ে, সবার সামনে এমন জায়গায় দেখা করুন',
      '',
      'সন্দেহ হলে profile এর Report বা Block button ব্যবহার করুন।',
    ].join('\n'),
  },
  report: {
    button: '🚫 report বা block করব কীভাবে',
    text: [
      'কেউ খারাপ আচরণ করলে বা টাকা চাইলে report করুন।',
      '',
      '১. সেই profile এর card এ Report button চাপুন।',
      '২. কারণটা সংক্ষেপে লিখুন।',
      '৩. আর দেখতে না চাইলে Block button চাপুন, তাহলে সেই profile আর আসবে না।',
      '',
      'ভুয়া profile হলে ব্যবস্থা নেওয়া হয়। নিজে থেকে ঝগড়া না করে report করাই ভালো।',
    ].join('\n'),
  },
  age: {
    button: '🌍 বয়স ও প্রবাসীদের জন্য',
    text: [
      'জীবনসঙ্গী শুধু ১৮ বছর বা তার বেশি বয়সীদের জন্য।',
      '',
      'প্রবাসী হলেও join করতে পারবেন। Profile তৈরির সময় এখন কোন দেশে আর কোন শহরে থাকেন, তা দিন। পছন্দের দেশও ঠিক করে রাখতে পারবেন, যাতে দেশে থাকা বা প্রবাসী, যেমনটা চান, তেমন profile আগে দেখানো হয়।',
      '',
      'জেলা বলতে যেখানে আপনার পরিবার থাকে, সেটা দিন।',
    ].join('\n'),
  },
};

// Buttons shown in the menu, two per row, app button first.
const MENU_TOPICS = ['join', 'search', 'profile', 'bio', 'photo', 'chat', 'edit', 'privacy', 'report', 'age'];

const WELCOME_TEXT = [
  'আসসালামু আলাইকুম। জীবনসঙ্গীতে স্বাগতম। 🌸',
  '',
  'বাংলাদেশি আর প্রবাসী পাত্র পাত্রীর বিয়ের matchmaking। নিচের button চেপে app খুলে ফ্রি profile তৈরি করুন।',
  '',
  'কিছু জানতে চাইলে নিচের বিষয়গুলোতে চাপ দিন, বা নিজে লিখে পাঠান। যেমন: কীভাবে join করব, পাত্রী খুঁজব কীভাবে, bio কীভাবে লিখব।',
].join('\n');

const PAYMENT_NEUTRAL_TEXT = 'ধন্যবাদ। নিচের button চেপে জীবনসঙ্গী app খুলুন, সেখান থেকে ফ্রি profile তৈরি করে পাত্র পাত্রী খোঁজা শুরু করুন।';

// Keyword rules, checked in order. Report and bio/photo/edit come before
// the broad profile rule so specific questions win.
const KEYWORD_RULES = [
  ['payment', ['stars', 'star kin', 'star kinbo', 'premium', 'payment', 'pay kor', 'price', 'dam koto', 'koto taka', 'khoroch', 'স্টার', 'প্রিমিয়াম', 'পেমেন্ট', 'দাম কত', 'খরচ কত', 'টাকা লাগবে', 'টাকা দিতে']],
  ['report', ['report', 'block', 'রিপোর্ট', 'ব্লক', 'taka chay', 'taka chaiche', 'taka chaise', 'টাকা চায়', 'টাকা চাইছে', 'টাকা চেয়েছে', 'vua profile', 'fake profile', 'ভুয়া', 'প্রতারণা', 'protarona', 'scam', 'kharap bebohar', 'খারাপ আচরণ', 'birokto', 'বিরক্ত']],
  ['bio', ['bio', 'বায়ো', 'নিজের সম্পর্কে', 'nijer somporke', 'about likh', 'about me']],
  ['photo', ['photo', 'chobi', 'chhobi', 'ছবি', 'picture', 'image upload']],
  ['edit', ['edit', 'change kor', 'poriborton', 'bodlabo', 'bodlate', 'update kor', 'পরিবর্তন', 'বদলাব', 'বদলাতে', 'এডিট', 'আপডেট']],
  ['privacy', ['privacy', 'gopon', 'nirapod', 'nirapotta', 'safe', 'গোপন', 'নিরাপদ', 'নিরাপত্তা', 'phone number', 'fon nombor', 'ফোন নম্বর', 'নম্বর দেখা']],
  ['age', ['boyos', 'boyosh', 'age limit', 'বয়স', 'probashi', 'প্রবাসী', 'bidesh theke', 'abroad', '18 bochor', '১৮ বছর']],
  ['chat', ['chat', 'message patha', 'kotha bol', 'match hole', 'match kivabe', 'match kemne', 'ম্যাচ', 'চ্যাট', 'কথা বলব', 'মেসেজ পাঠা', 'inbox']],
  ['search', ['khuj', 'khoj', 'search', 'find', 'patri chai', 'patro chai', 'meye khuj', 'chele khuj', 'bou khuj', 'bor khuj', 'খুঁজ', 'খোঁজ', 'পাত্রী চাই', 'পাত্র চাই', 'পাত্রী খুঁজ', 'পাত্র খুঁজ', 'bride', 'groom', 'biye korte chai', 'বিয়ে করতে চাই', 'like dibo', 'like kivabe']],
  ['join', ['join', 'sign up', 'signup', 'register', 'shuru kor', 'suru kor', 'kivabe asbo', 'যোগ দেব', 'যোগ দিব', 'জয়েন', 'শুরু করব', 'রেজিস্টার', 'account khul', 'অ্যাকাউন্ট খুল']],
  ['profile', ['profile', 'প্রোফাইল', 'account ban', 'id khul', 'আইডি']],
];

function normalize(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Returns a topic key, 'payment', or null when nothing matches.
function matchFaqTopic(text) {
  const t = normalize(text);
  if (!t) return null;
  for (const [topic, words] of KEYWORD_RULES) {
    if (words.some((w) => t.includes(w))) return topic;
  }
  return null;
}

function appButtonRow(appUrl, buttonText) {
  return [{ text: buttonText || '🌸 জীবনসঙ্গী app খুলুন', web_app: { url: appUrl } }];
}

function faqMenuKeyboard(appUrl) {
  const rows = [appButtonRow(appUrl, '🌸 ফ্রি প্রোফাইল তৈরি করুন')];
  for (let i = 0; i < MENU_TOPICS.length; i += 2) {
    rows.push(MENU_TOPICS.slice(i, i + 2).map((key) => ({
      text: FAQ_TOPICS[key].button, callback_data: 'faq:' + key,
    })));
  }
  return { inline_keyboard: rows };
}

function faqAnswerKeyboard(appUrl) {
  return { inline_keyboard: [
    appButtonRow(appUrl),
    [{ text: '❓ আরও প্রশ্ন দেখুন', callback_data: 'faq:menu' }],
  ] };
}

/*
  deps: telegramApi(method, payload), appUrl (string), appUrlWithSource
  (optional, for the group_onboard /start variant).
  Returns true when the update was handled here.
*/
function createPrivateFaq({ telegramApi, appUrl, appUrlWithSource }) {
  async function send(chatId, text, keyboard) {
    const data = await telegramApi('sendMessage', {
      chat_id: chatId, text,
      ...(keyboard ? { reply_markup: keyboard } : {}),
    });
    return !!(data && data.ok);
  }

  async function sendWelcome(chatId, opts = {}) {
    const url = opts.appUrl || appUrl;
    return send(chatId, opts.text || WELCOME_TEXT, faqMenuKeyboard(url));
  }

  async function sendTopic(chatId, topic) {
    if (topic === 'payment') {
      return send(chatId, PAYMENT_NEUTRAL_TEXT,
        { inline_keyboard: [appButtonRow(appUrl, '🌸 ফ্রি প্রোফাইল তৈরি করুন')] });
    }
    const entry = FAQ_TOPICS[topic];
    if (!entry) return sendWelcome(chatId);
    return send(chatId, entry.text, faqAnswerKeyboard(appUrl));
  }

  async function handleCallback(cq) {
    if (!cq || !cq.id) return false;
    const chat = cq.message && cq.message.chat;
    // Only our own FAQ buttons in private chat. Group buttons belong to
    // group.js and are left completely alone.
    if (!chat || chat.type !== 'private') return false;
    if (cq.from && cq.from.is_bot) return false;
    const data = String(cq.data || '');
    if (!data.startsWith('faq:')) return false;
    await telegramApi('answerCallbackQuery', { callback_query_id: cq.id });
    const topic = data.slice(4);
    if (topic === 'menu' || !FAQ_TOPICS[topic]) await sendWelcome(chat.id);
    else await sendTopic(chat.id, topic);
    return true;
  }

  async function handleMessage(msg) {
    if (!msg || !msg.chat || msg.chat.type !== 'private') return false;
    if (msg.from && msg.from.is_bot) return false;
    if (msg.successful_payment) return false; // payment path owns this
    const chatId = msg.chat.id;
    const text = typeof msg.text === 'string' ? msg.text.trim()
      : (typeof msg.caption === 'string' ? msg.caption.trim() : '');

    if (text.startsWith('/start')) {
      if (text.includes('group_onboard') && appUrlWithSource) {
        await sendWelcome(chatId, {
          appUrl: appUrlWithSource('group_onboard'),
          text: 'আসসালামু আলাইকুম। জীবনসঙ্গী গ্রুপ থেকে আসার জন্য ধন্যবাদ। 🌸\nনিচের button চাপলেই প্রায় ২ মিনিটে ফ্রি profile তৈরি হবে। ফোন নম্বর গোপন থাকবে।\n\nকিছু জানতে চাইলে নিচের বিষয়গুলোতে চাপ দিন।',
        });
      } else {
        await sendWelcome(chatId);
      }
      return true;
    }
    if (text.startsWith('/help') || text.startsWith('/faq') || text.startsWith('/menu')) {
      await sendWelcome(chatId);
      return true;
    }
    const topic = matchFaqTopic(text);
    if (topic) await sendTopic(chatId, topic);
    else await sendWelcome(chatId);
    return true;
  }

  async function handleUpdate(update) {
    if (!update) return false;
    if (update.callback_query) return handleCallback(update.callback_query);
    if (update.message) return handleMessage(update.message);
    return false;
  }

  return { handleUpdate, handleMessage, handleCallback, sendWelcome, sendTopic };
}

module.exports = {
  createPrivateFaq, matchFaqTopic, faqMenuKeyboard, faqAnswerKeyboard,
  FAQ_TOPICS, MENU_TOPICS, WELCOME_TEXT, PAYMENT_NEUTRAL_TEXT,
};
