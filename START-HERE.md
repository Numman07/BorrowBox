# BorrowBox — এখান থেকে শুরু করুন (Windows)

এই গাইডটা আপনার নিজের Windows কম্পিউটারে BorrowBox চালানোর জন্য।
কোনো টাকা লাগবে না, কোনো ওয়েবসাইটে আপলোডও হবে না — সবকিছু
আপনার কম্পিউটারেই চলবে (127.0.0.1, মানে শুধু এই কম্পিউটার)।

> সতর্কতা: এই Windows গাইডটা Phoenix-এর Linux কম্পিউটারে তৈরি ও
> পরীক্ষা করা হয়েছে। আসল Windows কম্পিউটারে এখনো চালিয়ে দেখা হয়নি —
> তাই কোনো ধাপে আটকে গেলে স্ক্রিনশট পাঠাবেন, ঠিক করে দেব।

## ১. যা যা লাগবে (একবারই ইনস্টল)

1. **Node.js 20 বা তার বেশি** — https://nodejs.org থেকে LTS সংস্করণ।
2. **PostgreSQL 16** — https://www.postgresql.org/download/windows/
   ইনস্টলের সময় `postgres` ব্যবহারকারীর পাসওয়ার্ড মনে রাখবেন।
   pgAdmin-ও সাথে ইনস্টল করে নিন (ডেটাবেস দেখার জন্য সুবিধা হবে)।
3. **VS Code** (ঐচ্ছিক, কোড দেখার জন্য)।

Docker লাগবে না। আপনার ল্যাপটপে Docker আছে, চাইলে পরে ব্যবহার করা
যাবে, কিন্তু সাধারণভাবে চালাতে PostgreSQL-ই যথেষ্ট।

## ২. ডেটাবেস তৈরি (একবারই)

PowerShell খুলুন (Start মেনুতে "PowerShell" লিখে Enter), তারপর:

প্রথমে প্রজেক্ট ফোল্ডারে setup চালান — এটা `.env` তৈরি করবে
নিজস্ব গোপন পাসওয়ার্ডসহ (পাসওয়ার্ড স্ক্রিনে ছাপা হবে না):

```powershell
cd "C:\Users\YourName\BorrowBox"
npm run local:setup
```

তারপর `.env` ফাইল খুলে `DATABASE_URL`-এর পাসওয়ার্ডটা দেখে
নিন, আর PostgreSQL-এ সেই পাসওয়ার্ড দিয়ে ব্যবহারকারী বানান:

```powershell
psql -U postgres
```

```sql
CREATE USER borrowbox WITH PASSWORD '<.env থেকে পাসওয়ার্ড>';
CREATE DATABASE borrowbox OWNER borrowbox;
CREATE DATABASE borrowbox_test OWNER borrowbox;
CREATE DATABASE borrowbox_shadow OWNER borrowbox;
\q
```

মানে: অ্যাপের নিজের ব্যবহারকারী `borrowbox`, আর তিনটা আলাদা
ডেটাবেস — আসল, টেস্টের আর Prisma-র shadow। টেস্ট কখনো আসল
ডেটা ছোঁবে না।

তারপর আবার setup চালান:

```powershell
npm run local:setup
```

এটা যা করবে:

- সব প্যাকেজ ইনস্টল করবে (`npm ci`)।
- কানেকশন যাচাই করে ডেটাবেসে টেবিল তৈরি করবে (migration)।
- ডেমো ডেটা বসাবে **না** — নিজের আসল ব্যবহারের জন্য এটাই ঠিক।

ডেমো ডেটা চাইলে আলাদাভাবে (শুধু পরীক্ষার জন্য):

```powershell
npm run local:setup -- --demo
```

`MFA_ENCRYPTION_KEY`-টা আলাদা জায়গায় (পাসওয়ার্ড ম্যানেজারে)
কপি করে রাখুন — এটা হারালে অ্যাডমিনের MFA আবার সেটআপ
করতে হবে।

সব ঠিক আছে কিনা দেখতে:

```powershell
npm run local:doctor
```

## ৪. চালানো

```powershell
npm run local:start
```

তারপর ব্রাউজারে খুলুন: **http://localhost:5173**

ডেমো অ্যাকাউন্ট (শুধু নিজের কম্পিউটারের জন্য):

- `ayesha.demo@borrowbox.local` / `DemoPass123!`
- `tanvir.demo@borrowbox.local` / `DemoPass123!`
- `nusrat.demo@borrowbox.local` / `DemoPass123!`

বন্ধ করতে: যে PowerShell-এ চলছে সেখানে `Ctrl+C`, অথবা অন্য
PowerShell থেকে `npm run local:stop`।

আবার চালালে আগের লিস্টিং, বুকিং, মেসেজ সব থেকে যাবে — স্টার্ট
কখনো ডেটা মুছে না, আবার seed-ও করে না।

## ৫. নিজেকে অ্যাডমিন/মডারেটর বানানো

প্রথমে ওয়েবসাইটে নিজের অ্যাকাউন্ট খুলুন, তারপর:

```powershell
npm run make-moderator -- your@email.com
```

অ্যাডমিন বানানোর নিয়ম: আগে মডারেটর হয়ে প্রোফাইল থেকে MFA
(two-factor) চালু করুন, তারপর অন্য অ্যাডমিন আপনাকে অ্যাডমিন
করতে পারবে। প্রথম অ্যাডমিনের ক্ষেত্রে এই শর্ত শিথিল থাকে।

## ৬. ব্যাকআপ ও ফেরত আনা

```powershell
npm run local:backup
```

`backups\` ফোল্ডারে তারিখসহ ব্যাকআপ তৈরি হবে (ডেটাবেস + আপলোড
করা ছবি + checksum)। `.env`-এর গোপন চাবি ব্যাকআপে থাকে না —
আলাদা করে রাখুন।

ফেরত আনতে (আলাদা ডেটাবেসে, আসলটা ছোঁয়া হয় না):

```powershell
createdb -U postgres borrowbox_restore
npm run local:restore -- backups\borrowbox-2026-... --target-db borrowbox_restore --target-uploads C:\BorrowBox-restore-uploads
```

## ৭. সাধারণ সমস্যা

- **"port already in use"** — আগেরবারের সার্ভার চলছে। `npm run local:stop`
  দিন, না হলে Task Manager-এ Node বন্ধ করুন। অন্য প্রোগ্রামের
  পোর্ট হলে `.env`-এ `PORT` বদলে দিন।
- **ডেটাবেসে কানেক্ট হচ্ছে না** — PostgreSQL সার্ভিস চলছে কিনা
  দেখুন (Services অ্যাপে "postgresql"), আর `.env`-এর পাসওয়ার্ড মিলছে কিনা।
- **ইমেইল আসছে না** — লোকালে আসল ইমেইল যায় না। যাচাই/পাসওয়ার্ড
  রিসেটের লিংক `MAIL_OUTBOX_DIR` ফোল্ডারে ফাইল হিসেবে জমে।
- **`npm` চেনে না** — Node.js ইনস্টলের পর PowerShell বন্ধ করে
  আবার খুলুন।

## ৮. টেস্ট চালানো (ঐচ্ছিক)

```powershell
npm run test:api
npm run test:db
npm run test:web
```

টেস্ট শুধু `borrowbox_test` ডেটাবেস ব্যবহার করে।

## Upgrade safety (existing data)

Pause writers, take a verified backup first
(`npm run local:backup`), then run
`npm run prisma:migrate:deploy`. That command first runs
`scripts/check-upgrade.mjs` (read-only) and stops before
migrating if duplicate settings revisions or multiple
pending email changes exist. Reconcile with
`scripts/migration-preflight.sql` (transactional, archives
every conflicting row, never auto-deletes), then rerun.
Direct `prisma migrate deploy` bypasses the check — do not
use it on existing data.
