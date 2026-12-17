(() => {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const yen = (value) => `${Number(value).toLocaleString("ja-JP")}円`;
  const page = typeof location !== "undefined"
    ? (location.pathname.split("/").pop() || "index.html")
    : "index.html";
  const reducedMotion = typeof matchMedia !== "undefined"
    && matchMedia("(prefers-reduced-motion: reduce)").matches;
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

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const randomItem = (items) => items[Math.floor(Math.random() * items.length)];
  const sumPrice = (items) => items.reduce((sum, item) => sum + item.price, 0);

  function weightedPick(pool, weightOf) {
    let total = 0;
    const weights = pool.map((item) => {
      const weight = Math.max(0, weightOf(item) || 0);
      total += weight;
      return weight;
    });
    if (total <= 0) return randomItem(pool);
    let roll = Math.random() * total;
    for (let i = 0; i < pool.length; i += 1) {
      roll -= weights[i];
      if (roll <= 0) return pool[i];
    }
    return pool[pool.length - 1];
  }

  /* ---------------- 予算内で複数抽選 ---------------- */

  // 予算内に収まる組み合わせを多数試行し、予算の使い切り具合と品数の
  // バランスが良いものを選ぶ。試行ごとに価格の偏りを変えることで、
  // 毎回同じ組み合わせにならないようにする。
  function pickBudgetCombo(candidates, budget, maxItems) {
    const affordable = candidates.filter((item) => item.price <= budget);
    if (!affordable.length) return null;
    const desired = maxItems === 1
      ? 1
      : clamp(Math.round(budget / 380), 2, Math.min(maxItems, affordable.length));
    const order = new Map(candidates.map((item, index) => [item.id, index]));
    let best = null;

    for (let trial = 0; trial < 700; trial += 1) {
      const bias = -0.6 + Math.random() * 2.2; // 安い寄り〜高い寄り
      const remaining = [...affordable];
      const chosen = [];
      let total = 0;
      while (chosen.length < maxItems) {
        const pool = remaining.filter((item) => total + item.price <= budget);
        if (!pool.length) break;
        if (chosen.length >= desired && Math.random() < 0.3) break;
        const item = weightedPick(pool, (candidate) => {
          let weight = Math.pow(candidate.price / 300, bias);
          if (chosen.some((picked) => picked.category === candidate.category)) weight *= 0.55;
          if (chosen.some((picked) => picked.name === candidate.name)) weight *= 0.01;
          if (candidate.name === "キッズドリンクバー") weight *= 0.2;
          if (candidate.category === "物販") weight *= 0.35;
          if (candidate.category === "トッピング") weight *= 0.5;
          if (candidate.category === "酒(ボトル)") weight *= 0.6;
          return weight;
        });
        chosen.push(item);
        total += item.price;
        remaining.splice(remaining.indexOf(item), 1);
      }
      if (!chosen.length) continue;
      const categories = new Set(chosen.map((item) => item.category)).size;
      let score = (total / budget) * 100
        - Math.abs(chosen.length - desired) * 3
        + categories * 1.2
        + Math.random() * 5;
      if (chosen.length < Math.min(2, maxItems, affordable.length)) score -= 30;
      if (!best || score > best.score) best = { items: chosen, total, score };
    }
    if (!best) return null;
    best.items.sort((a, b) => order.get(a.id) - order.get(b.id));
    return { items: best.items, total: best.total };
  }

  /* ---------------- おまかせフルコース ---------------- */

  const COURSE_STAGES = [
    { key: "drink", label: "ドリンク", categories: ["ドリンクバー", "酒", "酒(ボトル)"] },
    { key: "starter", label: "前菜", categories: ["前菜", "おつまみ", "サラダ", "スープ"] },
    { key: "main", label: "主菜", categories: ["パスタ", "ピザ", "ドリア&グラタン", "肉"] },
    { key: "side", label: "サイド", categories: ["パン", "ライス", "トッピング"] },
    { key: "dessert", label: "デザート", categories: ["デザート(すぐに)", "デザート(あとで)"] },
    { key: "other", label: "その他", categories: [] }
  ];
  const stageByKey = new Map(COURSE_STAGES.map((stage) => [stage.key, stage]));

  function stageOf(item) {
    return COURSE_STAGES.find((stage) => stage.categories.includes(item.category))
      || stageByKey.get("other");
  }

  // 物販とキッズドリンクバーはコースの構成要素として不自然なため除く。
  function omakasePool(items, selected) {
    return items.filter((item) =>
      selected.includes(item.category)
      && item.category !== "物販"
      && item.name !== "キッズドリンクバー");
  }

  function targetUnitsPerPerson(perPerson) {
    if (perPerson < 600) return 1.5;
    if (perPerson < 900) return 2.5;
    if (perPerson < 1300) return 3.2;
    if (perPerson < 1800) return 3.8;
    return 4.4;
  }

  function omakaseCaps(people, availableCount) {
    return {
      drink: people,
      starter: people + Math.ceil(people / 2),
      main: availableCount <= 2 ? people * 2 : people + Math.ceil(people / 2),
      side: people,
      dessert: people,
      other: people
    };
  }

  // 人数と1人あたり予算から、各コースの品数（数量）の目安を決める。
  // 試行ごとに少し揺らして、構成に幅を持たせる。
  function planOmakaseCounts(people, perPerson, available, caps) {
    const counts = { drink: 0, starter: 0, main: 0, side: 0, dessert: 0, other: 0 };
    const has = (key) => available.has(key);
    if (has("main")) {
      counts.main = perPerson < 420 ? Math.max(1, Math.ceil(people / 2)) : people;
    } else if (has("starter")) {
      counts.starter = people; // 主菜がない場合は前菜を中心にする
    }
    if (has("starter") && has("main")) {
      if (perPerson >= 1700) counts.starter = Math.ceil(people * 0.75);
      else if (perPerson >= 1050) counts.starter = Math.ceil(people / 2);
      else if (perPerson >= 720) counts.starter = Math.ceil(people / 3);
    }
    if (has("drink")) {
      if (perPerson >= 650) counts.drink = people;
      else if (perPerson >= 500) counts.drink = Math.ceil(people / 2);
    }
    if (has("side")) {
      if (perPerson >= 1700) counts.side = people;
      else if (perPerson >= 1050) counts.side = Math.ceil(people / 2);
    }
    if (has("dessert")) {
      if (perPerson >= 1150) counts.dessert = people;
      else if (perPerson >= 880) counts.dessert = Math.ceil(people / 2);
    }
    if (has("other")) counts.other = Math.ceil(people / 2);

    for (const key of Object.keys(counts)) {
      if (!has(key)) { counts[key] = 0; continue; }
      const roll = Math.random();
      if (roll < 0.18) counts[key] -= 1;
      else if (roll > 0.86) counts[key] += 1;
      counts[key] = clamp(counts[key], 0, caps[key]);
    }
    if (has("main")) counts.main = Math.max(1, counts.main);

    // 使えるコースが少ない場合は、目安の総品数に近づくよう振り分ける。
    const targetUnits = Math.round(people * targetUnitsPerPerson(perPerson));
    const fillOrder = ["main", "starter", "side", "dessert", "drink", "other"];
    let guard = 0;
    while (Object.values(counts).reduce((a, b) => a + b, 0) < targetUnits && guard < 60) {
      guard += 1;
      const candidates = fillOrder.filter((key) => has(key) && counts[key] < caps[key]);
      if (!candidates.length) break;
      counts[randomItem(candidates)] += 1;
    }
    return counts;
  }

  function omakaseItemWeight(item, chosen, people, perPerson, bias) {
    let weight = Math.pow(item.price / 350, bias);
    if (item.category === "ドリンクバー") {
      weight *= item.name === "セットドリンクバー" ? 3 : 0.7;
    }
    if (item.category === "酒(ボトル)" || item.name.startsWith("マグナム")) {
      weight *= people >= 2 && perPerson >= 1400 ? 0.3 : 0.02;
    }
    if (item.category === "トッピング") weight *= 0.25;
    if (item.category === "デザート(すぐに)") weight *= 0.45; // コースでは「あとで」を優先
    if (item.name.includes("Wサイズ") && people === 1) weight *= 0.3;
    if (chosen.some((picked) => picked.item.id === item.id)) {
      // ドリンクバーは人数分そろうのが自然。それ以外は重複を控えめに。
      weight *= item.category === "ドリンクバー" ? 2.5 : 0.35;
    } else if (chosen.some((picked) => picked.item.name === item.name)) {
      weight *= 0.001; // デザート「すぐに／あとで」の同名重複を避ける
    }
    if (chosen.some((picked) => picked.item.category === item.category)) weight *= 0.75;
    return weight;
  }

  function pickOmakaseCourse(items, selected, people, budget) {
    const pool = omakasePool(items, selected);
    if (!pool.length) return null;
    const byStage = new Map(COURSE_STAGES.map((stage) => [stage.key, []]));
    pool.forEach((item) => byStage.get(stageOf(item).key).push(item));
    const available = new Set(
      COURSE_STAGES.filter((stage) => byStage.get(stage.key).length).map((stage) => stage.key));
    const caps = omakaseCaps(people, available.size);
    const perPerson = budget / people;
    const minPrice = {};
    for (const key of available) {
      minPrice[key] = Math.min(...byStage.get(key).map((item) => item.price));
    }
    const cheapest = Math.min(...pool.map((item) => item.price));
    let best = null;
    // 大人数では1試行が重くなるため、試行回数を減らして応答を保つ。
    const trials = people <= 2 ? 600 : people <= 4 ? 400 : people <= 8 ? 300 : 200;
    for (let trial = 0; trial < trials; trial += 1) {
      const counts = planOmakaseCounts(people, perPerson, available, caps);
      const bias = clamp((perPerson - 1050) / 650, -1.3, 1.5) + (Math.random() - 0.5) * 0.8;
      const chosen = []; // { item, stage }
      let remaining = budget;

      // 主菜を先に確保し、残りのコース分に最低額を残しながら選ぶ。
      const slots = [];
      for (const key of ["main", "starter", "drink", "dessert", "side", "other"]) {
        for (let i = 0; i < counts[key]; i += 1) slots.push(key);
      }
      slots.forEach((key, index) => {
        const reserve = slots.slice(index + 1)
          .reduce((sum, later) => sum + (minPrice[later] || 0), 0);
        const affordable = byStage.get(key)
          .filter((item) => item.price <= remaining - reserve);
        if (!affordable.length) return;
        const item = weightedPick(affordable,
          (candidate) => omakaseItemWeight(candidate, chosen, people, perPerson, bias));
        chosen.push({ item, stage: key });
        remaining -= item.price;
      });

      // 余りがあれば、上限の範囲で品数を足して予算に近づける。
      let guard = 0;
      while (remaining >= cheapest && remaining / budget > 0.04 && guard < 30) {
        guard += 1;
        const stageCounts = {};
        chosen.forEach(({ stage }) => { stageCounts[stage] = (stageCounts[stage] || 0) + 1; });
        const fillStages = [...available].filter((key) =>
          (stageCounts[key] || 0) < caps[key]
          && minPrice[key] <= remaining
          && !(key === "main" && perPerson < 1500 && (stageCounts.main || 0) >= people));
        if (!fillStages.length) break;
        const preference = { starter: 3, side: 2, dessert: 2, drink: 1, main: 1, other: 1 };
        const key = weightedPick(fillStages, (stage) => preference[stage] || 1);
        const affordable = byStage.get(key).filter((item) => item.price <= remaining);
        if (!affordable.length) break;
        const item = weightedPick(affordable,
          (candidate) => omakaseItemWeight(candidate, chosen, people, perPerson, bias - 0.3));
        chosen.push({ item, stage: key });
        remaining -= item.price;
      }

      // 品数を増やさずに使い切るため、同コースの上位メニューへ差し替える。
      for (let i = 0; i < 24 && remaining >= 50 && chosen.length; i += 1) {
        if (Math.random() < 0.35) continue;
        const index = Math.floor(Math.random() * chosen.length);
        const current = chosen[index];
        const upgrades = byStage.get(current.stage).filter((item) =>
          item.price > current.item.price
          && item.price - current.item.price <= remaining
          && !chosen.some((picked, j) => j !== index && picked.item.name === item.name));
        if (!upgrades.length) continue;
        const item = weightedPick(upgrades,
          (candidate) => 0.3 + (candidate.price - current.item.price) / remaining);
        remaining -= item.price - current.item.price;
        chosen[index] = { item, stage: current.stage };
      }

      if (!chosen.length) continue;
      const total = budget - remaining;
      const units = chosen.length;
      const stageSet = new Set(chosen.map(({ stage }) => stage));
      const seen = new Map();
      chosen.forEach(({ item }) => seen.set(item.id, (seen.get(item.id) || 0) + 1));
      let duplicates = 0;
      for (const [id, count] of seen) {
        const item = pool.find((candidate) => candidate.id === id);
        if (count > 1 && item.category !== "ドリンクバー") duplicates += count - 1;
      }
      let score = (total / budget) * 100
        - Math.abs(units / people - targetUnitsPerPerson(perPerson)) * 5
        - duplicates * 1.6
        + new Set(chosen.map(({ item }) => item.category)).size * 0.7
        + Math.random() * 4;
      if (available.has("main")) score += stageSet.has("main") ? 8 : -25;
      if (stageSet.has("starter")) score += 4;
      if (stageSet.has("dessert")) score += 3;
      if (stageSet.has("drink")) score += 3;
      if (stageSet.has("side")) score += 2;
      // 主菜・ドリンク・デザートは人数分そろう構成を優先する。
      const stageCounts = {};
      chosen.forEach(({ stage }) => { stageCounts[stage] = (stageCounts[stage] || 0) + 1; });
      const bottleCount = chosen.filter(({ item }) => item.category === "酒(ボトル)").length;
      const ideal = {
        main: people,
        drink: perPerson >= 650 ? people : Math.ceil(people / 2),
        dessert: perPerson >= 1150 ? people : perPerson >= 880 ? Math.ceil(people / 2) : 0
      };
      for (const key of ["main", "drink", "dessert"]) {
        if (!available.has(key)) continue;
        const servings = key === "drink"
          ? Math.min(people, (stageCounts.drink || 0) + bottleCount * (people - 1))
          : (stageCounts[key] || 0);
        score -= Math.abs(servings - ideal[key]) * 2.2;
      }
      // トッピング単品はサイドとして弱いので控えめにする。
      score -= chosen.filter(({ item }) => item.category === "トッピング").length * 1.5;
      if (units < 2) score -= 15;
      if (!best || score > best.score) best = { chosen, total, score };
    }
    if (!best) return null;
    const stageOrder = new Map(COURSE_STAGES.map((stage, index) => [stage.key, index]));
    best.chosen.sort((a, b) => stageOrder.get(a.stage) - stageOrder.get(b.stage));
    return { chosen: best.chosen, total: best.total };
  }

  // 同じメニューを数量にまとめて表示用の行にする。
  function aggregateRows(chosen) {
    const rows = [];
    const byKey = new Map();
    for (const { item, stage } of chosen) {
      const key = `${stage}:${item.id}`;
      if (byKey.has(key)) byKey.get(key).qty += 1;
      else {
        const row = { stage, item, qty: 1 };
        byKey.set(key, row);
        rows.push(row);
      }
    }
    return rows;
  }

  /* ---------------- スロット風の抽選演出 ---------------- */

  let activeSkip = null;

  // duration の間 onTick(progress, elapsedMs) を呼び、間隔を徐々に
  // 広げて減速させる。抽選ボタンを押すとスキップできる。
  function runSlot(duration, onTick) {
    if (reducedMotion || duration <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      let timer = null;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (activeSkip === finish) activeSkip = null;
        resolve();
      };
      activeSkip = finish;
      const start = performance.now();
      const step = () => {
        const elapsed = performance.now() - start;
        if (elapsed >= duration) { finish(); return; }
        onTick(elapsed / duration, elapsed);
        const progress = elapsed / duration;
        timer = setTimeout(step, 45 + Math.pow(progress, 2) * 175);
      };
      step();
    });
  }

  function setBusy(element, busy) {
    if (!element) return;
    element.setAttribute("aria-busy", busy ? "true" : "false");
    // 回転中の文字を読み上げさせない。確定後に読み上げる。
    element.setAttribute("aria-live", busy ? "off" : "polite");
  }

  /* ---------------- 共通の表示部品 ---------------- */

  async function loadMenu() {
    const response = await fetch("menu.jsonl", { cache: "no-cache" });
    if (!response.ok) throw new Error(`メニューデータを読み込めませんでした (${response.status})`);
    const text = await response.text();
    const items = text.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => {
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
    const categories = [...new Set(items.map((item) => item.category))];
    const saved = storage.get(storageKey, null);
    root.replaceChildren();

    categories.forEach((category) => {
      const label = document.createElement("label");
      label.className = "category-item";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = category;
      checkbox.checked = Array.isArray(saved) ? saved.includes(category) : true;
      checkbox.addEventListener("change", () => {
        storage.set(storageKey, [...root.querySelectorAll("input:checked")].map((input) => input.value));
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
      root.querySelectorAll("input").forEach((input) => { input.checked = checked; });
      storage.set(storageKey, checked ? categories : []);
      updateCount();
    }
    $("#select-all")?.addEventListener("click", () => setAll(true));
    $("#select-none")?.addEventListener("click", () => setAll(false));
    updateCount();
    return () => [...root.querySelectorAll("input:checked")].map((input) => input.value);
  }

  function renderNotice(container, message) {
    container.className = "";
    const notice = document.createElement("div");
    notice.className = "notice";
    notice.textContent = message;
    container.replaceChildren(notice);
  }

  // rows: [{ stage, item, qty }]。quantity=true で単価・数量・小計の列になる。
  function createResultTable(rows, { quantity = false, stageHeading = "カテゴリー" } = {}) {
    const wrap = document.createElement("div");
    wrap.className = quantity ? "table-wrap table-wrap-wide" : "table-wrap";
    const table = document.createElement("table");
    const thead = document.createElement("thead");
    thead.innerHTML = quantity
      ? `<tr><th>${stageHeading}</th><th>メニュー名</th><th>注文番号</th><th class="num">単価</th><th class="num">数量</th><th class="num">小計</th></tr>`
      : `<tr><th>${stageHeading}</th><th>メニュー名</th><th>注文番号</th><th class="num">価格</th></tr>`;
    const tbody = document.createElement("tbody");
    const rowEls = rows.map((row) => {
      const tr = document.createElement("tr");
      const stage = document.createElement("td"); stage.textContent = row.stage;
      const name = document.createElement("td");
      const nameSpan = document.createElement("span"); nameSpan.className = "slot-name";
      name.append(nameSpan);
      const id = document.createElement("td");
      tr.append(stage, name, id);
      const cells = { tr, name: nameSpan, id, qty: row.qty };
      if (quantity) {
        const unit = document.createElement("td"); unit.className = "num price";
        const qty = document.createElement("td"); qty.className = "num";
        const qtySpan = document.createElement("span"); qtySpan.className = "qty";
        qtySpan.textContent = `×${row.qty}`;
        qty.append(qtySpan);
        const subtotal = document.createElement("td"); subtotal.className = "num price";
        tr.append(unit, qty, subtotal);
        cells.unit = unit; cells.subtotal = subtotal;
      } else {
        const price = document.createElement("td"); price.className = "num price";
        tr.append(price);
        cells.price = price;
      }
      tbody.append(tr);
      return cells;
    });
    const totalRow = document.createElement("tr"); totalRow.className = "total-row";
    const totalLabel = document.createElement("td");
    totalLabel.colSpan = quantity ? 5 : 3;
    const totalPrice = document.createElement("td"); totalPrice.className = "num price";
    totalRow.append(totalLabel, totalPrice);
    tbody.append(totalRow);
    table.append(thead, tbody);
    wrap.append(table);
    rows.forEach((row, index) => setRowItem(rowEls[index], row.item));
    return { wrap, rowEls, totalLabel, totalPrice };
  }

  function setRowItem(rowEl, item) {
    rowEl.name.textContent = item.name;
    rowEl.id.textContent = item.id;
    if (rowEl.price) rowEl.price.textContent = yen(item.price);
    if (rowEl.unit) rowEl.unit.textContent = yen(item.price);
    if (rowEl.subtotal) rowEl.subtotal.textContent = yen(item.price * rowEl.qty);
  }

  // 各行をスロットのように回し、左上から順に止める。
  async function spinRows(rowEls, finalRows, poolForRow) {
    const count = rowEls.length;
    if (!count) return;
    const base = 650;
    const stagger = count > 1 ? Math.min(300, 1700 / (count - 1)) : 0;
    const landed = new Array(count).fill(false);
    rowEls.forEach((rowEl) => rowEl.tr.classList.add("is-spinning"));
    await runSlot(base + stagger * (count - 1), (progress, elapsed) => {
      rowEls.forEach((rowEl, index) => {
        if (landed[index]) return;
        if (elapsed >= base + stagger * index) {
          landed[index] = true;
          setRowItem(rowEl, finalRows[index].item);
          rowEl.tr.classList.remove("is-spinning");
          rowEl.tr.classList.add("is-landed");
        } else {
          const pool = poolForRow(index);
          if (pool.length) setRowItem(rowEl, randomItem(pool));
        }
      });
    });
    rowEls.forEach((rowEl, index) => {
      setRowItem(rowEl, finalRows[index].item);
      rowEl.tr.classList.remove("is-spinning");
      if (!landed[index]) rowEl.tr.classList.add("is-landed");
    });
  }

  function createBudgetSummary({ budget, total, people = null }) {
    const box = document.createElement("div");
    box.className = "budget-summary";
    const grid = document.createElement("div");
    grid.className = "summary-grid";
    const addItem = (label, value, className = "") => {
      const span = document.createElement("span");
      if (className) span.className = className;
      span.textContent = `${label} `;
      const strong = document.createElement("span");
      strong.className = "price";
      strong.textContent = value;
      span.append(strong);
      grid.append(span);
    };
    addItem("合計", yen(total), "summary-total");
    addItem("予算", yen(budget));
    addItem("残り", yen(budget - total));
    addItem("使用率", `${Math.round((total / budget) * 100)}%`);
    if (people) addItem("1人あたり", yen(Math.round(total / people)));
    box.append(grid);
    const bar = document.createElement("div");
    bar.className = "budget-bar";
    const fill = document.createElement("div");
    fill.className = "budget-bar-fill";
    bar.append(fill);
    box.append(bar);
    requestAnimationFrame(() => {
      fill.style.width = `${clamp((total / budget) * 100, 0, 100)}%`;
    });
    if (total / budget < 0.75) {
      const note = document.createElement("p");
      note.className = "summary-note";
      note.textContent = "選択中のカテゴリーや品数の上限のため、予算を使い切っていません。";
      box.append(note);
    }
    return box;
  }

  function readIntInput(input, min, max) {
    const value = Number(input?.value);
    if (!Number.isFinite(value) || value < min || value > max) return null;
    return Math.floor(value);
  }

  /* ---------------- 単品 / 予算内複数抽選ページ ---------------- */

  function drawSinglePage(items, getSelected) {
    const historyKey = "saizeriya-draw-history-v2";
    const settingsKey = "saizeriya-single-settings-v1";
    const settings = storage.get(settingsKey, {});
    let history = storage.get(historyKey, []);
    let currentText = "";
    let spinning = false;
    const result = $("#result");
    const tbody = $("#history-table tbody");
    const empty = $("#history-empty");
    const drawButton = $("#draw-button");
    const redraw = $("#redraw-button");
    const copy = $("#copy-result");
    const budgetControls = $("#budget-controls");
    const budgetInput = $("#budget");
    const maxItemsInput = $("#max-items");
    const modeInputs = [...document.querySelectorAll('input[name="draw-mode"]')];

    if (settings.budget) budgetInput.value = settings.budget;
    if (settings.maxItems) maxItemsInput.value = settings.maxItems;
    if (settings.mode) {
      modeInputs.forEach((input) => { input.checked = input.value === settings.mode; });
    }
    const mode = () => modeInputs.find((input) => input.checked)?.value || "single";
    const drawLabel = () => (mode() === "budget" ? "🎲 予算内で抽選する" : "🎲 抽選する");

    function saveSettings() {
      storage.set(settingsKey, {
        mode: mode(),
        budget: budgetInput.value,
        maxItems: maxItemsInput.value
      });
    }
    function applyMode() {
      budgetControls.hidden = mode() !== "budget";
      drawButton.textContent = drawLabel();
      result.className = "result-placeholder";
      result.textContent = mode() === "budget"
        ? "予算と最大品数を決めて、抽選ボタンを押してください。"
        : "カテゴリーを選んで、抽選ボタンを押してください。";
      currentText = "";
      redraw.disabled = true;
      copy.disabled = true;
      saveSettings();
    }
    modeInputs.forEach((input) => input.addEventListener("change", applyMode));
    [budgetInput, maxItemsInput].forEach((input) =>
      input.addEventListener("change", saveSettings));

    function renderHistory() {
      tbody.replaceChildren();
      history.forEach((item) => {
        const tr = document.createElement("tr");
        [item.id, item.name].forEach((value) => {
          const td = document.createElement("td"); td.textContent = value; tr.append(td);
        });
        const price = document.createElement("td");
        price.className = "num price"; price.textContent = yen(item.price); tr.append(price);
        tbody.append(tr);
      });
      empty.hidden = history.length > 0;
      $("#history-table").hidden = history.length === 0;
    }

    function pushHistory(picked) {
      history = [...picked, ...history].slice(0, 50);
      storage.set(historyKey, history);
      renderHistory();
    }

    function renderSingleCard(item, { spinningCard = false, landed = false } = {}) {
      result.className = `result-card${spinningCard ? " is-spinning" : ""}${landed ? " is-landed" : ""}`;
      result.replaceChildren();
      const label = document.createElement("div");
      label.className = "result-label";
      label.textContent = spinningCard ? "抽選中…" : "TODAY'S PICK";
      const frame = document.createElement("div");
      frame.className = "slot-frame";
      const name = document.createElement("div");
      name.className = "result-name slot-name";
      name.textContent = item.name;
      frame.append(name);
      const meta = document.createElement("div");
      meta.className = "result-meta";
      meta.textContent = `注文番号 ${item.id}　/　${item.category}`;
      const price = document.createElement("div");
      price.className = "price"; price.style.marginTop = "8px"; price.textContent = yen(item.price);
      result.append(label, frame, meta, price);
      return { name, meta, price };
    }

    async function draw() {
      const selected = getSelected();
      if (!selected.length) {
        renderNotice(result, "カテゴリーを1つ以上選択してください。");
        return;
      }
      const candidates = items.filter((item) => selected.includes(item.category));
      if (!candidates.length) return;

      if (mode() === "single") {
        const current = randomItem(candidates);
        const cells = renderSingleCard(current, { spinningCard: true });
        await runSlot(1250, () => {
          const tick = randomItem(candidates);
          cells.name.textContent = tick.name;
          cells.meta.textContent = `注文番号 ${tick.id}　/　${tick.category}`;
          cells.price.textContent = yen(tick.price);
        });
        renderSingleCard(current, { landed: true });
        currentText = `${current.name}（${current.category}） ${yen(current.price)} / 注文番号 ${current.id}`;
        pushHistory([current]);
        return;
      }

      const budget = readIntInput(budgetInput, 100, 100000);
      const maxItems = readIntInput(maxItemsInput, 1, 20);
      if (budget === null || maxItems === null) {
        renderNotice(result, "予算（100円以上）と最大品数（1〜20品）を入力してください。");
        (budget === null ? budgetInput : maxItemsInput).focus();
        return;
      }
      const combo = pickBudgetCombo(candidates, budget, maxItems);
      if (!combo) {
        const cheapest = Math.min(...candidates.map((item) => item.price));
        renderNotice(result,
          `予算 ${yen(budget)} 以内のメニューがありません。選択中のカテゴリーで最も安いメニューは ${yen(cheapest)} です。`);
        return;
      }
      const rows = combo.items.map((item) => ({ stage: item.category, item, qty: 1 }));
      const table = createResultTable(rows);
      table.totalLabel.textContent = "抽選中…";
      table.totalPrice.textContent = "—";
      result.className = "";
      result.replaceChildren(table.wrap);
      await spinRows(table.rowEls, rows,
        (index) => candidates.filter((item) => item.category === rows[index].stage));
      table.totalLabel.textContent = `合計（${rows.length}品）`;
      table.totalPrice.textContent = yen(combo.total);
      result.prepend(createBudgetSummary({ budget, total: combo.total }));
      currentText = [
        ...combo.items.map((item) => `${item.category}: ${item.name} ${yen(item.price)}（${item.id}）`),
        `合計: ${yen(combo.total)} / 予算: ${yen(budget)}（残り ${yen(budget - combo.total)}）`
      ].join("\n");
      pushHistory(combo.items);
    }

    async function startDraw() {
      if (spinning) { activeSkip?.(); return; }
      spinning = true;
      drawButton.textContent = "⏭ 演出をスキップ";
      redraw.disabled = true;
      copy.disabled = true;
      const controls = [...modeInputs, budgetInput, maxItemsInput];
      controls.forEach((control) => { control.disabled = true; });
      setBusy(result, true);
      try {
        await draw();
      } finally {
        spinning = false;
        drawButton.textContent = drawLabel();
        controls.forEach((control) => { control.disabled = false; });
        setBusy(result, false);
        redraw.disabled = !currentText;
        copy.disabled = !currentText;
      }
    }

    drawButton?.addEventListener("click", startDraw);
    redraw?.addEventListener("click", startDraw);
    $("#clear-history")?.addEventListener("click", () => {
      if (!history.length || !confirm("抽選履歴をすべて消去しますか？")) return;
      history = []; storage.set(historyKey, history); renderHistory();
    });
    copy?.addEventListener("click", async () => {
      if (!currentText) return;
      try { await navigator.clipboard.writeText(currentText); copy.textContent = "コピーしました"; }
      catch { copy.textContent = "コピーできませんでした"; }
      setTimeout(() => { copy.textContent = "結果をコピー"; }, 1600);
    });
    applyMode();
    renderHistory();
  }

  /* ---------------- フルコース抽選ページ ---------------- */

  function drawCoursePage(items, getSelected) {
    const settingsKey = "saizeriya-course-settings-v1";
    const settings = storage.get(settingsKey, {});
    let currentText = "";
    let spinning = false;
    const output = $("#course-result");
    const drawButton = $("#draw-button");
    const copy = $("#copy-result");
    const omakaseControls = $("#omakase-controls");
    const peopleInput = $("#people");
    const budgetInput = $("#course-budget");
    const perPersonOutput = $("#per-person");
    const modeInputs = [...document.querySelectorAll('input[name="course-mode"]')];

    if (settings.people) peopleInput.value = settings.people;
    if (settings.budget) budgetInput.value = settings.budget;
    if (settings.mode) {
      modeInputs.forEach((input) => { input.checked = input.value === settings.mode; });
    }
    const mode = () => modeInputs.find((input) => input.checked)?.value || "omakase";
    const drawLabel = () => (mode() === "omakase"
      ? "🍽️ おまかせフルコースを抽選"
      : "🍽️ フルコースを抽選");

    function updatePerPerson() {
      const people = readIntInput(peopleInput, 1, 20);
      const budget = readIntInput(budgetInput, 100, 200000);
      perPersonOutput.textContent = people && budget
        ? yen(Math.round(budget / people))
        : "—";
    }
    function saveSettings() {
      storage.set(settingsKey, {
        mode: mode(),
        people: peopleInput.value,
        budget: budgetInput.value
      });
    }
    function applyMode() {
      omakaseControls.hidden = mode() !== "omakase";
      drawButton.textContent = drawLabel();
      output.replaceChildren();
      const placeholder = document.createElement("div");
      placeholder.className = "result-placeholder";
      placeholder.textContent = mode() === "omakase"
        ? "人数と予算を決めて、おまかせフルコースを抽選してください。"
        : "カテゴリーを選んで、フルコースを抽選してください。";
      output.append(placeholder);
      currentText = "";
      copy.disabled = true;
      saveSettings();
    }
    modeInputs.forEach((input) => input.addEventListener("change", applyMode));
    [peopleInput, budgetInput].forEach((input) => {
      input.addEventListener("input", updatePerPerson);
      input.addEventListener("change", saveSettings);
    });
    const presetButtons = [...document.querySelectorAll("[data-per-person]")];
    presetButtons.forEach((button) => {
      button.addEventListener("click", () => {
        const people = readIntInput(peopleInput, 1, 20) || 1;
        budgetInput.value = String(Number(button.dataset.perPerson) * people);
        updatePerPerson();
        saveSettings();
      });
    });

    async function draw() {
      const selected = getSelected();
      if (!selected.length) {
        renderNotice(output, "カテゴリーを1つ以上選択してください。");
        return;
      }

      if (mode() === "classic") {
        const chosen = selected.map((category) => {
          const candidates = items.filter((item) => item.category === category);
          return candidates.length
            ? { item: randomItem(candidates), stage: category }
            : null;
        }).filter(Boolean);
        if (!chosen.length) return;
        const rows = aggregateRows(chosen);
        const total = sumPrice(chosen.map(({ item }) => item));
        const table = createResultTable(rows);
        table.totalLabel.textContent = "抽選中…";
        table.totalPrice.textContent = "—";
        output.replaceChildren(table.wrap);
        await spinRows(table.rowEls, rows,
          (index) => items.filter((item) => item.category === rows[index].stage));
        table.totalLabel.textContent = `合計（${rows.length}品）`;
        table.totalPrice.textContent = yen(total);
        currentText = [
          ...rows.map((row) => `${row.stage}: ${row.item.name} ${yen(row.item.price)}（${row.item.id}）`),
          `合計: ${yen(total)}`
        ].join("\n");
        return;
      }

      const people = readIntInput(peopleInput, 1, 20);
      const budget = readIntInput(budgetInput, 100, 200000);
      if (people === null || budget === null) {
        renderNotice(output, "人数（1〜20人）と合計予算（100円以上）を入力してください。");
        (people === null ? peopleInput : budgetInput).focus();
        return;
      }
      const course = pickOmakaseCourse(items, selected, people, budget);
      if (!course) {
        renderNotice(output,
          "おまかせコースを作れるカテゴリーが選択されていません。物販以外のカテゴリーを選んでください。");
        return;
      }
      const rows = aggregateRows(course.chosen)
        .map((row) => ({ ...row, stage: stageByKey.get(row.stage).label }));
      const units = rows.reduce((sum, row) => sum + row.qty, 0);
      const pool = omakasePool(items, selected);
      const table = createResultTable(rows, { quantity: true, stageHeading: "コース" });
      table.totalLabel.textContent = "抽選中…";
      table.totalPrice.textContent = "—";
      output.replaceChildren(table.wrap);
      await spinRows(table.rowEls, rows, (index) => {
        const stageLabel = rows[index].stage;
        return pool.filter((item) => stageOf(item).label === stageLabel);
      });
      table.totalLabel.textContent = `合計（${units}品・${people}人）`;
      table.totalPrice.textContent = yen(course.total);
      output.prepend(createBudgetSummary({ budget, total: course.total, people }));
      currentText = [
        `おまかせフルコース（${people}人・予算 ${yen(budget)}）`,
        ...rows.map((row) =>
          `${row.stage}: ${row.item.name} ×${row.qty} ${yen(row.item.price * row.qty)}（${row.item.id}）`),
        `合計: ${yen(course.total)} / 1人あたり: ${yen(Math.round(course.total / people))}（残り ${yen(budget - course.total)}）`
      ].join("\n");
    }

    async function startDraw() {
      if (spinning) { activeSkip?.(); return; }
      spinning = true;
      drawButton.textContent = "⏭ 演出をスキップ";
      copy.disabled = true;
      const controls = [...modeInputs, peopleInput, budgetInput, ...presetButtons];
      controls.forEach((control) => { control.disabled = true; });
      setBusy(output, true);
      try {
        await draw();
      } finally {
        spinning = false;
        drawButton.textContent = drawLabel();
        controls.forEach((control) => { control.disabled = false; });
        setBusy(output, false);
        copy.disabled = !currentText;
      }
    }

    drawButton?.addEventListener("click", startDraw);
    copy?.addEventListener("click", async () => {
      if (!currentText) return;
      try { await navigator.clipboard.writeText(currentText); copy.textContent = "コピーしました"; }
      catch { copy.textContent = "コピーできませんでした"; }
      setTimeout(() => { copy.textContent = "コースをコピー"; }, 1600);
    });
    updatePerPerson();
    applyMode();
  }

  /* ---------------- メニュー一覧ページ ---------------- */

  function setupDatabase(items) {
    const body = $("#database-table tbody");
    const search = $("#search");
    const filter = $("#category-filter");
    const categories = [...new Set(items.map((item) => item.category))];
    categories.forEach((category) => {
      const option = document.createElement("option");
      option.value = category; option.textContent = category; filter.append(option);
    });
    $("#database-count").textContent = `全 ${items.length} 品`;
    function render() {
      const query = search.value.trim().toLocaleLowerCase("ja");
      const category = filter.value;
      const filtered = items.filter((item) =>
        (!category || item.category === category)
        && (!query || `${item.id} ${item.name} ${item.category}`.toLocaleLowerCase("ja").includes(query)));
      body.replaceChildren();
      filtered.forEach((item) => {
        const tr = document.createElement("tr");
        [item.id, item.name, item.category].forEach((value) => {
          const td = document.createElement("td"); td.textContent = value; tr.append(td);
        });
        const price = document.createElement("td");
        price.className = "num price"; price.textContent = yen(item.price); tr.append(price);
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

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", async () => {
      try {
        const items = await loadMenu();
        if (page === "disp_data.html") setupDatabase(items);
        else {
          const key = page === "fullcourse.html"
            ? "saizeriya-course-categories-v2"
            : "saizeriya-single-categories-v2";
          const getSelected = setupCategories(items, key);
          if (page === "fullcourse.html") drawCoursePage(items, getSelected);
          else drawSinglePage(items, getSelected);
        }
      } catch (error) { showError(error); console.error(error); }
    });
  }

  // Node 上のテストから抽選ロジックだけを検証できるようにする。
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { pickBudgetCombo, pickOmakaseCourse, aggregateRows, stageOf };
  }
})();
