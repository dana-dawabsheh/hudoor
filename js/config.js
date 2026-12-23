// ================================================================
//  هذا الملف الوحيد الذي تعدلينه.
//  طالما apiKey فاضي، التطبيق يعمل بوضع التجربة ببيانات وهمية.
// ================================================================

// الصقي هنا القيم من: Firebase > Project settings > Your apps
export const firebaseConfig = {
  apiKey: "AIzaSyAWhHPG_hgUZjIvvBLHIrUB46ga5fCqUsk",
  authDomain: "hudoor-labs.firebaseapp.com",
  projectId: "hudoor-labs",
  appId: "1:399246503854:web:f306987b3a9f95dd50e23f"
};

// إيميل Google الذي تدخلين به على لوحة الدكتورة.
// لازم يكون نفس الإيميل المكتوب داخل firestore.rules
export const TEACHER_EMAIL = "itsdon120@gmail.com";

// كل كم ثانية يتغير الكود على الشاشة
export const QR_SECONDS = 4;

// يوقف التسجيل لحاله بعد هذا العدد من الدقائق لو نسيتيه مفتوح
export const AUTO_CLOSE_MINUTES = 20;
