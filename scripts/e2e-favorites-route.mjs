// Use the trainer's existing fixture, with one ungrouped favourite.
export async function checkFavoritesRoute(page, home, name) {
  const ready = () => page.waitForSelector('#dba-catalogue[data-state="ready"] #dba-fav-muscle', {timeout:15000});
  await page.goto(home+'#/favorites');
  await ready();
  await page.reload();
  await ready();
  await page.selectOption('#dba-fav-muscle','_none');
  await page.waitForFunction(expected =>
    document.querySelector('#dba-fav-muscle')?.value==='_none' &&
    [...document.querySelectorAll('#dba-fav-list .dba-draft-name')].some(el=>el.textContent===expected),
    name,{timeout:10000});
  await page.goto(home+'#/catalogue');
  await page.waitForSelector('#dba-fav',{state:'hidden'});
  await page.goto(home+'#/favorites');
  await ready();
  await page.selectOption('#dba-fav-muscle','');
  await page.waitForFunction(() => document.querySelector('#dba-fav-muscle')?.value === '');
  await page.goto(home+'#/catalogue');
  await page.waitForSelector('#dba-fav',{state:'hidden'});
}
