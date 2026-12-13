'use strict';
/*
  Demo seed data. Clearly fake profiles for local testing only.
  Run manually: npm run seed
  Never run this against a production database with real users.
*/
// Demo seed is OFF in production and against Turso, unless explicitly allowed.
if ((process.env.NODE_ENV === 'production' || process.env.TURSO_DATABASE_URL) && process.env.ALLOW_SEED !== '1') {
  console.error('Seed বন্ধ: production/Turso database এ demo data ঢোকানো যাবে না। সত্যিই চাইলে ALLOW_SEED=1 দিন।');
  process.exit(1);
}
process.env.DB_PATH = process.env.DB_PATH || require('path').join(__dirname, 'data', 'jibonsongi.db');
const crypto = require('crypto');
// Reuse server DB setup without starting the HTTP listener.
const { db, initDb } = require('./server');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}

const demo = [
  // username, name, gender, dob, district, country, city, probashi, profession, education
  ['demo_fatema', 'ফাতেমা (Demo)', 'female', '2000-03-14', 'ঢাকা', 'Bangladesh', 'মিরপুর', 0, 'শিক্ষক', 'অনার্স'],
  ['demo_ayesha', 'আয়েশা (Demo)', 'female', '1999-07-02', 'চট্টগ্রাম', 'Bangladesh', 'চট্টগ্রাম', 0, 'চাকরি', 'মাস্টার্স'],
  ['demo_nusrat', 'নুসরাত (Demo)', 'female', '2001-11-20', 'সিলেট', 'UK', 'লন্ডন', 1, 'চাকরি', 'অনার্স'],
  ['demo_sharmin', 'শারমিন (Demo)', 'female', '1998-05-09', 'খুলনা', 'Bangladesh', 'খুলনা', 0, 'ডাক্তার', 'মাস্টার্স'],
  ['demo_tania', 'তানিয়া (Demo)', 'female', '2002-01-25', 'রাজশাহী', 'Bangladesh', 'রাজশাহী', 0, 'ছাত্র/ছাত্রী', 'অনার্স'],
  ['demo_mim', 'মিম (Demo)', 'female', '2000-09-17', 'কুমিল্লা', 'Bangladesh', 'কুমিল্লা', 0, 'গৃহিণী', 'HSC'],
  ['demo_ruma', 'রুমা (Demo)', 'female', '1997-12-03', 'বরিশাল', 'Bangladesh', 'বরিশাল', 0, 'সরকারি চাকরি', 'মাস্টার্স'],
  ['demo_rahim', 'রহিম (Demo)', 'male', '1995-04-11', 'ঢাকা', 'Saudi Arabia', 'রিয়াদ', 1, 'প্রবাসী শ্রমিক', 'HSC'],
  ['demo_karim', 'করিম (Demo)', 'male', '1994-08-23', 'নারায়ণগঞ্জ', 'Bangladesh', 'নারায়ণগঞ্জ', 0, 'ব্যবসা', 'অনার্স'],
  ['demo_arif', 'আরিফ (Demo)', 'male', '1996-02-15', 'গাজীপুর', 'Malaysia', 'কুয়ালালামপুর', 1, 'প্রবাসী শ্রমিক', 'ডিপ্লোমা'],
  ['demo_sakib', 'সাকিব (Demo)', 'male', '1993-10-30', 'ঢাকা', 'Bangladesh', 'উত্তরা', 0, 'ইঞ্জিনিয়ার', 'মাস্টার্স'],
  ['demo_hasan', 'হাসান (Demo)', 'male', '1997-06-18', 'ময়মনসিংহ', 'Bangladesh', 'ময়মনসিংহ', 0, 'শিক্ষক', 'অনার্স'],
];

(async () => {
  await initDb();
  let created = 0;
  for (const [username, name, gender, dob, district, country, city, probashi, profession, education] of demo) {
    const exists = await db.get('SELECT id FROM users WHERE username = ?', [username]);
    if (exists) continue;
    const info = await db.run('INSERT INTO users (username, pass_hash) VALUES (?, ?)', [username, hashPassword('demo1234')]);
    const id = Number(info.lastInsertRowid);
    await db.run('UPDATE users SET referral_code = ? WHERE id = ?', ['JSDEMO' + id, id]);
    await db.run(`INSERT INTO profiles (user_id,name,gender,dob,district,country,city,probashi,profession,education,marital_status,religious_practice,height_cm,about)
      VALUES (?,?,?,?,?,?,?,?,?,?, 'never_married','নিয়মিত নামাজ পড়ি', ?, ?)`,
      [id, name, gender, dob, district, country, city, probashi, profession, education,
        gender === 'female' ? 160 : 172,
        'এটা demo profile, শুধু পরীক্ষার জন্য। আসল user নন।']);
    created++;
  }
  console.log(`Seed শেষ: ${created}টা demo profile তৈরি হয়েছে। Demo login: demo_rahim / demo1234 (সবার password একই)`);
  process.exit(0);
})();
