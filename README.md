# دفتر الحضور

تطبيق ويب لتسجيل حضور اللابات بكود QR يتغير كل 4 ثواني.
HTML وJavaScript مع Firebase (Google Sign-In وFirestore).

| الملف | شو بيعمل |
|---|---|
| `teacher.html` | لوحة الدكتورة |
| `index.html` | صفحة الطالب التي يفتحها الكود |
| `js/config.js` | الإعدادات، الملف الذي تعدلينه |
| `firestore.rules` | قواعد الحماية على السيرفر |
| `js/demo.js` | بيانات وهمية لوضع التجربة |

## الخطوة 1: جربيه ببيانات وهمية

1. على GitHub اعملي Repository جديد باسم `hudoor` ويكون Public.
2. فكي الضغط، ومن **Add file > Upload files** اسحبي كل **محتويات** المجلد، مع مجلدات `js` و`vendor`.
3. **Settings > Pages**، اختاري Branch: `main` ثم Save. انتظري دقيقة أو ثنتين.
4. افتحي `https://USERNAME.github.io/hudoor/teacher.html`

بهذا الوضع كل شي محفوظ بمتصفحك بس، فالتلفون ما بيقدر يسجل. استخدمي لينك "جربي كطالب" تحت الكود.

## الخطوة 2: شغليه فعلياً مع Firebase

من https://console.firebase.google.com :

1. **Create a project**. Google Analytics مش ضروري.
2. **Authentication > Get started > Google > Enable**.
3. **Authentication > Settings > Authorized domains > Add domain** واكتبي `USERNAME.github.io`
4. **Firestore Database > Create database**، واختاري Production mode.
5. تبويب **Rules**: امسحي الموجود، والصقي محتوى `firestore.rules`، وغيري `your-email@gmail.com` لإيميلك، ثم **Publish**.
6. **Project settings > General > Your apps > Web**: سجلي التطبيق، وانسخي `apiKey` و`authDomain` و`projectId` و`appId`.
7. على GitHub عدلي `js/config.js`: الصقي القيم الأربع، وحطي إيميلك نفسه.

قيم Firebase بهذا الملف مش سرية. الحماية من القواعد بالخطوة 5. لا ترفعي أبداً ملف أسماء طلاب على GitHub.

## الخطوة 3: افحصيه قبل أول لاب

اعملي سكشن تجريبي فيه رقمين لإلك ولصاحبتك، وتأكدي من هذول:

- [ ] تلفون بيمسح الكود ويربط الرقم، والاسم بيطلع عندك.
- [ ] بعد التسجيل، انسخي لينك الصفحة وافتحيه بتلفون ثاني: ما لازم يسجل.
- [ ] صوري الكود، واستني 20 ثانية، وامسحي الصورة: لازم يقول الكود انتهى.
- [ ] اكبسي "مش موجود"، وخلي نفس الطالب يمسح مرة ثانية: ما لازم يرجع حاضر.
- [ ] افتحي `teacher.html` بحساب Google ثاني: ما لازم يدخل.

## أول لاب

أول مرة الطالب بيدخل بحساب Google وبيربط رقمه، وغالباً الكود بينتهي خلالها فبيمسح مرة ثانية.
الأسهل تبعتي لهم لينك `https://USERNAME.github.io/hudoor/` قبل اللاب يربطوا أرقامهم من البيت.
