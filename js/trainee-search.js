// M04. Только уже загруженные активные связи. Запрос не попадает в URL или хранилище.
(() => {
  const normalize = text => String(text || '').normalize('NFC').toLowerCase()
    .replaceAll('ё','е').trim().replace(/\s+/g,' ');
  const key = link => link.client?.id || link.client_id || link.id;
  const name = link => normalize(link.client?.full_name || 'Клиент');
  function matches(value, query) {
    const haystack = normalize(value);
    return normalize(query).split(' ').every(word => haystack.includes(word));
  }

  // Метка служит для сверки списка и карточки. Никогда не использовать её для переходов.
  function labels(links) {
    const groups = new Map(), result = new Map();
    for (const link of links) {
      if (!groups.has(name(link))) groups.set(name(link), []);
      groups.get(name(link)).push(link);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const used = new Set();
      for (const link of group.sort((a,b) => String(key(a)).localeCompare(String(key(b))))) {
        let n = 0;
        for (const char of String(link.id || key(link))) n = (31*n + char.charCodeAt(0)) >>> 0;
        let suffix = n % 1000000;
        while (used.has(suffix)) suffix = (suffix+1) % 1000000;
        used.add(suffix);
        result.set(key(link), 'Тёзка · ' + String(suffix).padStart(6,'0'));
      }
    }
    return result;
  }

  let query = '', back = null, owner = null;
  function reset() { query = ''; back = null; owner = null; }
  function filter() {
    const input = document.getElementById('trainee-query');
    if (!input) return;
    query = input.value;
    const list = document.getElementById('trainee-results');
    const rows = list.querySelectorAll('[data-trainee-row]');
    let count = 0;
    for (const row of rows) {
      row.hidden = !matches(row.dataset.traineeName, query);
      if (!row.hidden) count++;
    }
    const summary = list.querySelector('[data-inactive-summary]');
    if (summary) summary.hidden = !!normalize(query);
    document.getElementById('trainee-clear').hidden = !query;
    document.getElementById('trainee-count').textContent = count
      ? 'Найдено ' + count + ' из ' + rows.length
      : 'Никого не нашли. Проверьте имя или очистите поиск.';
  }

  function capture(actor) {
    if (owner !== actor) { reset(); owner = actor; return null; }
    const invite = document.querySelector('.trainee-invite');
    return {invite, focused:invite?.contains(document.activeElement) ? document.activeElement : null,
      target: captureSearch()};
  }

  function captureSearch() {
    const input = document.getElementById('trainee-query');
    if (!input) return null;
    const focused = document.activeElement;
    const row = focused?.closest('[data-trainee-row]');
    if (row) return {id:row.dataset.traineeRow, top:row.getBoundingClientRect().top};
    if (focused === input) return {caret:[input.selectionStart,input.selectionEnd]};
    if (focused?.id === 'trainee-clear') return {clear:true};
    return null;
  }

  function mount(previous) {
    // При фоновой перерисовке сохраняем форму и результат отправки только в том же аккаунте.
    const form = document.querySelector('.trainee-invite');
    if (form && previous?.invite) {
      form.replaceWith(previous.invite);
      previous.focused?.focus({preventScroll:true});
    }
    const input = document.getElementById('trainee-query');
    if (!input) return;
    const clear = document.getElementById('trainee-clear');
    input.value = query;
    input.oninput = filter;
    clear.onclick = () => { input.value = ''; filter(); input.focus(); };
    filter();
    const list = document.getElementById('trainee-results');
    list.onclick = event => {
      const row = event.target.closest('[data-trainee-row]');
      if (!row || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      back = {id:row.dataset.traineeRow,top:row.getBoundingClientRect().top};
    };
    const target = back || previous?.target;
    back = null;
    if (!target) return;
    if (target.caret) {
      input.focus({preventScroll:true});
      input.setSelectionRange(...target.caret);
    } else if (target.clear) clear.focus({preventScroll:true});
    else {
      const row = Array.from(list.querySelectorAll('[data-trainee-row]'))
        .find(r => r.dataset.traineeRow === target.id && !r.hidden);
      if (!row) {
        input.focus();
        document.getElementById('trainee-count').textContent += ' Выбранный подопечный больше не отображается.';
        return;
      }
      row.focus({preventScroll:true});
      const restore = () => {
        if (document.activeElement === row && row.isConnected)
          window.scrollBy(0, row.getBoundingClientRect().top - target.top);
      };
      restore();
      requestAnimationFrame(restore);
    }
  }
  window.fitoTraineeSearch = {matches, labels, reset, capture, mount};
})();
