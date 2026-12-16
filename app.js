
(() => {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const yen = (value) => `${Number(value).toLocaleString("ja-JP")}円`;
  const page = location.pathname.split("/").pop() || "index.html";
  const storage = {
    get(key, fallback) {
      try { const value = localStorage.getItem(key); return value === null ? fallback : JSON.parse(value); }
      catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage may be unavailable. */ }
    },
    remove(key) { try { localStorage.removeItem(key); } catch { /* Ignore unavailable storage. */ } }
  };

  async function loadMenu() {
    const response = await fetch("menu.jsonl", { cache: "no-cache" });
    if (!response.ok) throw new Error(`メニューデータを読み込めませんでした (${response.status})`);
    const text = await response.text();
    const items = text.split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
      try {
        const item = JSON.parse(line);
        if (item.id == null || !item.name || !item.category || !Number.isFinite(Number(item.price))) {
          throw new Error("必須項目が不足しています");
        }
        return { id: String(item.id), name: String(item.name), category: String(item.category), price: Number(item.price) };
      } catch (error) {
        throw new Error(`${index + 1}行目のデータ形式が不正です: ${error.message}`);
      }
    });
    if (!items.length) throw new Error("メニューデータが空です。");
    return items;
  }

  function showError(error) {
    const main = $("main");
    if (!main) return;
    const notice = document.createElement("p");
    notice.className = "notice";
    notice.setAttribute("role", "alert");
    notice.textContent = `${error.message} menu.jsonl が同じフォルダーにあることを確認してください。`;
    main.prepend(notice);
  }

  function setupCategories(items, storageKey) {
    const root = $("#category-list");
    if (!root) return () => [];
    const categories = [...new Set(items.map(item => item.category))];
    const saved = storage.get(storageKey, null);
    root.replaceChildren();

    categories.forEach(category => {
      const label = document.createElement("label");
      label.className = "category-item";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = category;
      checkbox.checked = Array.isArray(saved) ? (saved.includes(category)) : true;
      checkbox.addEventListener("change", () => {
        storage.set(storageKey, [...root.querySelectorAll("input:checked")].map(input => input.value));
        updateCount();
      });
      label.append(checkbox, document.createTextNode(category));
      root.append(label);
    });

    function updateCount() {
      const checked = root.querySelectorAll("input:checked").length;
      const counter = $("#selected-count");
      if (counter) counter.textContent = `${checked} / ${categories.length} カテゴリー選択中`;
    }
    function setAll(checked) {
      root.querySelectorAll("input").forEach(input => { input.checked = checked; });
      storage.set(storageKey, checked ? categories : []);
      updateCount();
    }
    $("#select-all")?.addEventListener("click", () => setAll(true));
    $("#select-none")?.addEventListener("click", () => setAll(false));
    updateCount();
    return () => [...root.querySelectorAll("input:checked")].map(input => input.value);
  }

  function drawSingle(items, getSelected) {
    const historyKey = "saizeriya-draw-history-v2";
    let history = storage.get(historyKey, []);
    let current = null;
    const result = $("#result");
    const tbody = $("#history-table tbody");
    const empty = $("#history-empty");
    const redraw = $("#redraw-button");
    const copy = $("#copy-result");

    function renderHistory() {
      tbody.replaceChildren();
      history.forEach(item => {
        const tr = document.createElement("tr");
        [item.id, item.name].forEach(value => {
          const td = document.createElement("td"); td.textContent = value; tr.append(td);
        });
        const price = document.createElement("td"); price.className = "num price"; price.textContent = yen(item.price); tr.append(price);
        tbody.append(tr);
      });
      empty.hidden = history.length > 0;
      $("#history-table").hidden = history.length === 0;
    }
    function draw() {
      const selected = getSelected();
      if (!selected.length) {
        result.className = "notice";
        result.textContent = "カテゴリーを1つ以上選択してください。";
        return;
      }
      const candidates = items.filter(item => selected.includes(item.category));
      if (!candidates.length) return;
      current = candidates[Math.floor(Math.random() * candidates.length)];
      result.className = "result-card";
      result.replaceChildren();
      const label = document.createElement("div"); label.className = "result-label"; label.textContent = "TODAY'S PICK";
      const name = document.createElement("div"); name.className = "result-name"; name.textContent = current.name;
      const meta = document.createElement("div"); meta.className = "result-meta"; meta.textContent = `注文番号 ${current.id}　/　${current.category}`;
      const price = document.createElement("div"); price.className = "price"; price.style.marginTop = "8px"; price.textContent = yen(current.price);
      result.append(label, name, meta, price);
      history.unshift(current);
      history = history.slice(0, 50);
      storage.set(historyKey, history);
      renderHistory();
      redraw.disabled = false;
      copy.disabled = false;
    }
    $("#draw-button")?.addEventListener("click", draw);
    redraw?.addEventListener("click", draw);
    $("#clear-history")?.addEventListener("click", () => {
      if (!history.length || !confirm("抽選履歴をすべて消去しますか？")) return;
      history = []; storage.set(historyKey, history); renderHistory();
    });
    copy?.addEventListener("click", async () => {
      if (!current) return;
      const text = `${current.name}（${current.category}） ${yen(current.price)} / 注文番号 ${current.id}`;
      try { await navigator.clipboard.writeText(text); copy.textContent = "コピーしました"; }
      catch { copy.textContent = "コピーできませんでした"; }
      setTimeout(() => { copy.textContent = "結果をコピー"; }, 1600);
    });
    renderHistory();
  }

  function drawCourse(items, getSelected) {
    let currentText = "";
    const output = $("#course-result");
    const copy = $("#copy-result");
    $("#draw-button")?.addEventListener("click", () => {
      const selected = getSelected();
      if (!selected.length) {
        output.innerHTML = '<div class="notice">カテゴリーを1つ以上選択してください。</div>';
        copy.disabled = true; return;
      }
      const chosen = selected.map(category => {
        const candidates = items.filter(item => item.category === category);
        return candidates.length ? candidates[Math.floor(Math.random() * candidates.length)] : null;
      }).filter(Boolean);
      if (!chosen.length) return;
      const total = chosen.reduce((sum, item) => sum + item.price, 0);
      const wrap = document.createElement("div");
      wrap.className = "table-wrap";
      const table = document.createElement("table");
      const thead = document.createElement("thead");
      thead.innerHTML = "<tr><th>カテゴリー</th><th>メニュー名</th><th>注文番号</th><th class='num'>価格</th></tr>";
      const tbody = document.createElement("tbody");
      chosen.forEach(item => {
        const tr = document.createElement("tr");
        [item.category, item.name, item.id].forEach(value => { const td = document.createElement("td"); td.textContent = value; tr.append(td); });
        const price = document.createElement("td"); price.className = "num price"; price.textContent = yen(item.price); tr.append(price);
        tbody.append(tr);
      });
      const totalRow = document.createElement("tr"); totalRow.className = "total-row";
      const totalLabel = document.createElement("td"); totalLabel.colSpan = 3; totalLabel.textContent = `合計（${chosen.length}品）`;
      const totalPrice = document.createElement("td"); totalPrice.className = "num price"; totalPrice.textContent = yen(total);
      totalRow.append(totalLabel, totalPrice); tbody.append(totalRow);
      table.append(thead, tbody); wrap.append(table);
      output.replaceChildren(wrap);
      currentText = [...chosen.map(item => `${item.category}: ${item.name} ${yen(item.price)}（${item.id}）`), `合計: ${yen(total)}`].join("\n");
      copy.disabled = false;
    });
    copy?.addEventListener("click", async () => {
      if (!currentText) return;
      try { await navigator.clipboard.writeText(currentText); copy.textContent = "コピーしました"; }
      catch { copy.textContent = "コピーできませんでした"; }
      setTimeout(() => { copy.textContent = "コースをコピー"; }, 1600);
    });
  }

  function setupDatabase(items) {
    const body = $("#database-table tbody");
    const search = $("#search");
    const filter = $("#category-filter");
    const categories = [...new Set(items.map(item => item.category))];
    categories.forEach(category => {
      const option = document.createElement("option"); option.value = category; option.textContent = category; filter.append(option);
    });
    $("#database-count").textContent = `全 ${items.length} 品`;
    function render() {
      const query = search.value.trim().toLocaleLowerCase("ja");
      const category = filter.value;
      const filtered = items.filter(item =>
        (!category || item.category === category) &&
        (!query || `${item.id} ${item.name} ${item.category}`.toLocaleLowerCase("ja").includes(query))
      );
      body.replaceChildren();
      filtered.forEach(item => {
        const tr = document.createElement("tr");
        [item.id, item.name, item.category].forEach(value => { const td = document.createElement("td"); td.textContent = value; tr.append(td); });
        const price = document.createElement("td"); price.className = "num price"; price.textContent = yen(item.price); tr.append(price);
        body.append(tr);
      });
      $("#result-count").textContent = `${filtered.length} 件を表示`;
      if (!filtered.length) {
        const tr = document.createElement("tr"); const td = document.createElement("td");
        td.colSpan = 4; td.className = "history-empty"; td.textContent = "該当するメニューがありません。";
        tr.append(td); body.append(tr);
      }
    }
    search.addEventListener("input", render);
    filter.addEventListener("change", render);
    render();
  }

  document.addEventListener("DOMContentLoaded", async () => {
    try {
      const items = await loadMenu();
      if (page === "disp_data.html") setupDatabase(items);
      else {
        const key = page === "fullcourse.html" ? "saizeriya-course-categories-v2" : "saizeriya-single-categories-v2";
        const getSelected = setupCategories(items, key);
        if (page === "fullcourse.html") drawCourse(items, getSelected);
        else drawSingle(items, getSelected);
      }
    } catch (error) { showError(error); console.error(error); }
  });
})();
