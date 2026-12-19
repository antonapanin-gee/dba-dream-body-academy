// DBA feature flags (classic script: loaded in <head> of index.html and account.html, before
// any other script). A hidden feature keeps its code and data — flip one value to bring it back.
window.DBA_FEATURES = Object.freeze({
  // DBA-M07 правка 4 (owner-approved 2026-12-18): the food (KBJU) catalogue is hidden — the
  // «Продукты (КБЖУ)» block on the catalogue page and «КБЖУ» in the menu. Trainer nutrition
  // plans and the client's daily summary are NOT affected. true = show the catalogue again.
  foodCatalogue: false,
  // Раунд 2, правка 6 (owner-approved 2026-12-19): «Фото профиля» on account.html — upload
  // (gallery / camera), square crop, replace, delete. false = hide the upload; photos already
  // saved keep showing next to the names.
  avatarUpload: true,
  // Раунд 2, правка 7 (owner-approved 2026-12-19): «Мои фотографии» — progress photos (client
  // menu item, upload, feed, «до / после», reminder; the trainer's «Фотографии» tile and feed).
  // false = hide the section everywhere; the photos stay stored and private.
  progressPhotos: true,
});
