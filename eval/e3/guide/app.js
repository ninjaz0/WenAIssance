(() => {
  const $ = (id) => document.getElementById(id);
  const { sets, names, supplement } = JSON.parse($("data").textContent);
  const tasks = {
    e3: supplement ? "E3 补采" : "E3 识纹",
    e2: "E2 晶格",
    f2: "F2 精选",
  };
  // 有些浏览器让所有 file: 页面共用存储。分开解压的副本也必须隔离。
  const prefix = `wen-label-v1:${location.pathname}:`;
  const lastKey =
    prefix +
    Object.values(sets)
      .map((set) => set.batch)
      .join(":");
  const own = (obj, key) => Object.hasOwn(obj, key);
  const storage = window.createGuideStorage(prefix, lastKey);
  const canPickFile =
    typeof window.showSaveFilePicker === "function" && window.top === window;
  $("fileOption").hidden = !canPickFile;
  const files = new Map();
  let revision = 0,
    saving = false;
  let task = Object.keys(sets)[0],
    author = "",
    records = {},
    index = 0,
    page = 0;
  let row,
    draft,
    zoom = 1,
    drag,
    loaded = false,
    transient = false,
    afterSign,
    changedAsGuest = false;
  const motif = () => task === "e3";
  const group = () => sets[task];
  const storageKey = () => `${prefix + group().batch}:${author}`;
  const first = () => (page ? 150 : 0);
  const limit = () =>
    motif() && !page ? Math.min(150, group().rows.length) : group().rows.length;
  const batch = () => group().rows.slice(first(), limit());
  const saved = (item) => records[item.id]?.saved === true;
  const fileStem = () => {
    const name = author.replace(/[^\p{L}\p{N}_-]+/gu, "_");
    return supplement ? `supplement-e3-${name}` : `${task}-${name}`;
  };
  const clone = (obj) => JSON.parse(JSON.stringify(obj));
  const empty = () =>
    motif()
      ? { decision: "keep", label: "", region: "", evidence: "", point: null }
      : { status: "ok", points: [], span: [1, 1], color: false, note: "" };

  function message(text, error = false) {
    $("message").classList.toggle("error", error);
    $("message").textContent = text;
  }
  function warn(text) {
    $("problem").textContent = text;
    $("alert").hidden = !text;
    $("rescueFile").hidden = !canPickFile || !author;
    $("rescueBackup").hidden = !author;
  }
  function persist(text) {
    $("persist").textContent = text;
    $("persist").hidden = !text;
  }
  function backupText() {
    return `${JSON.stringify({
      version: 1,
      task,
      batch: group().batch,
      author,
      records,
      page,
    })}\n`;
  }
  function failureReason(error) {
    if (error?.name === "QuotaExceededError") return "浏览器存储空间不足。";
    if (error?.name === "SecurityError" || error?.name === "NotAllowedError")
      return "当前窗口限制了本地存储。";
    return "浏览器未能保存。";
  }
  function saveToFile(file) {
    const text = backupText();
    // 按请求顺序写入，每次都等上次关闭文件，避免慢写把较新的进度盖掉。
    file.pending = file.pending
      .catch(() => {})
      .then(async () => {
        const stream = await file.handle.createWritable();
        try {
          await stream.write(text);
          await stream.close();
        } catch (err) {
          try {
            await stream.abort();
          } catch {}
          throw err;
        }
      });
    return file.pending;
  }
  function write() {
    if (!author) return;
    const id = ++revision;
    const key = storageKey();
    const file = files.get(key);
    let browser, failure;
    try {
      browser = storage.save(
        key,
        JSON.stringify(records),
        JSON.stringify({ task, author, page }),
      );
    } catch (err) {
      failure = err;
    }
    function finish(fileError) {
      if (id !== revision) return;
      saving = false;
      transient = !!failure && (!file || !!fileError);
      if (fileError) files.delete(key);
      if (transient) {
        persist("");
        warn(
          (fileError ? "进度文件写入失败。" : failureReason(failure)) +
            "进度仅在本页，请勿刷新。" +
            (canPickFile ? "请启用文件保存，或先下载备份。" : "请先下载备份。"),
        );
      } else {
        warn(
          fileError ? "文件写入失败，进度已保存在浏览器。请重新选择文件。" : "",
        );
        persist(
          file && !fileError
            ? `已写入 ${file.handle.name}`
            : browser
              ? "已保存到浏览器备用存储"
              : "",
        );
      }
    }
    if (!browser && !file) return finish();
    saving = true;
    persist("正在保存进度…");
    const local = browser?.catch((err) => {
      failure = err;
    });
    const disk = file
      ? saveToFile(file).then(
          () => null,
          (err) => err,
        )
      : null;
    Promise.all([local, disk]).then(([, err]) => finish(err));
  }
  function dirty() {
    if (!author) changedAsGuest = true;
    records[row.id] = { draft: clone(draft), saved: false };
    write();
    progress();
    message(
      !author
        ? "填写署名后才能保存进度。"
        : transient
          ? "草稿仅保留在当前页面。"
          : "草稿已暂存，点保存后计入进度。",
    );
  }
  function buttons(id, labels) {
    for (const [value, text] of Object.entries(labels)) {
      const el = document.createElement("button");
      el.value = value;
      el.textContent = text;
      $(id).append(el);
    }
  }
  function selected(id, value) {
    for (const el of $(id).children)
      el.setAttribute("aria-pressed", String(el.value === value));
  }
  function progress() {
    const rows = batch(),
      count = rows.filter(saved).length;
    $("meter").max = rows.length;
    $("meter").value = count;
    $("count").textContent = `已完成 ${count} / ${rows.length}`;
    $("pending").disabled = count === rows.length;
    $("prev").disabled = index === first();
    $("skip").disabled = rows.length === 1;
    const jump = $("jump");
    if (jump.options.length !== rows.length) {
      jump.replaceChildren();
      rows.forEach((_, i) => {
        jump.add(new Option("", String(i + first())));
      });
    }
    rows.forEach((item, i) => {
      const rec = records[item.id];
      const mark = rec?.saved
        ? rec.draft.status && rec.draft.status !== "ok"
          ? "  待复核"
          : "  ✓"
        : rec
          ? "  草稿"
          : "";
      const text = `${String(i + 1 + first()).padStart(3, "0")}  ·  ${item.id}${mark}`;
      if (jump.options[i].text !== text) jump.options[i].text = text;
    });
    jump.value = String(index);
  }

  function openTask(key, part = 0, who = author) {
    const old = [task, author, page];
    task = key;
    author = who;
    page = key === "e3" ? part : 0;
    let incoming = {};
    if (author) {
      const raw = storage.read(storageKey());
      if (raw) {
        try {
          incoming = validate(JSON.parse(raw));
        } catch {
          [task, author, page] = old;
          warn("这份本机进度无法读取，已停止载入以免覆盖。请检查备份。");
          return false;
        }
      }
    }
    revision++;
    saving = transient = false;
    persist("");
    warn("");
    records = incoming;
    changedAsGuest = false;
    $("who").textContent = author || "填写署名";
    $("batch").hidden = !motif() || group().rows.length <= 150;
    $("batch").value = String(page);
    $("setTitle").hidden = !$("batch").hidden;
    $("setTitle").textContent = motif()
      ? supplement
        ? "补采预审 · 不计分"
        : "识纹复核"
      : task === "e2"
        ? "真实织物"
        : "精选织物";
    $("motif").hidden = !motif();
    $("lattice").hidden = motif();
    selected("sets", key);
    resume();
    if (author) write();
    return true;
  }
  function resume() {
    const next = batch().findIndex((item) => !saved(item));
    show(first() + Math.max(0, next));
  }
  function show(i) {
    if (i < first() || i >= limit()) return;
    index = i;
    row = group().rows[i];
    const rec = records[row.id];
    draft = rec ? clone(rec.draft) : empty();
    drag = null;
    zoom = 1;
    loaded = false;
    $("paper").hidden = true;
    $("loading").hidden = false;
    $("loading").textContent = "正在打开图片…";
    $("title").textContent = row.title;
    $("source").href = row.url;
    $("credit").textContent = motif()
      ? [row.holder, row.accession, row.culture, row.period, "CC0"]
          .filter(Boolean)
          .join(" · ")
      : `${row.work.join(" × ")} 像素 · CC0 · 在当前工作图上点选`;
    $("excerpt").textContent = row.excerpt || "";
    $("excerpt").hidden = !row.excerpt;
    const photo = $("photo"),
      expected = row;
    photo.onload = () => {
      if (expected !== row) return;
      if (
        photo.naturalWidth !== row.work[0] ||
        photo.naturalHeight !== row.work[1]
      ) {
        $("loading").textContent = "尺寸不符，请使用包内原图。";
        return;
      }
      loaded = true;
      $("loading").hidden = true;
      $("paper").hidden = false;
      resize();
    };
    photo.onerror = () => {
      $("loading").textContent = "图片未找到，请完整解压后再打开 index.html。";
    };
    photo.src = row.img;
    if (motif()) {
      $("region").value = draft.region;
      $("evidence").value = draft.evidence;
      updateDecision();
    } else {
      $("note").value = draft.note;
      $("color").checked = draft.color;
      [$("na").value, $("nb").value] = draft.span;
      $("advanced").open = draft.color || draft.span.some((n) => n !== 1);
      updateSteps();
    }
    document.querySelector(".form").scrollTop = 0;
    progress();
    message(
      rec?.saved
        ? "本张已保存。修改后请重新保存。"
        : rec
          ? "已恢复草稿。"
          : author
            ? "按 Ctrl / ⌘ + Enter 也可保存并继续。"
            : "首次保存时请填写署名。",
    );
  }
  function updateDecision() {
    const keep = draft.decision === "keep";
    $("mobileTip").textContent = keep
      ? "点一下主体，再到下方选类别和依据。"
      : "请在下方说明理由。";
    selected("decision", draft.decision);
    selected("classes", draft.label);
    $("kept").hidden = $("third").hidden = $("useTitle").hidden = !keep;
    $("useExcerpt").hidden = !keep || !row.excerpt;
    $("evidence-label").textContent = keep
      ? "馆方依据"
      : draft.decision === "unsure"
        ? "哪里拿不准？"
        : "为什么排除？";
    $("evidence").placeholder = keep
      ? "确认题名支持该类别后再引用，或填写馆方说明"
      : "简述理由，例如主体被遮挡";
    draw();
  }
  function updateSteps() {
    const ok = draft.status === "ok",
      n = draft.points.length;
    selected("status", draft.status);
    $("pointForm").hidden = !ok;
    $("unresolved").hidden = ok;
    $("undo").disabled = $("clear").disabled = !n;
    [...$("steps").children].forEach((el, i) => {
      el.classList.toggle("active", i === n);
    });
    $("step").textContent = [
      "先点 O。选容易反复找到的细节，比如花心或尖角。",
      "再点 A。沿一个方向，找到下一个完全相同的细节。",
      "最后点 B。从 O 出发换个方向，三个点不能在一条线上。",
      "检查网格交点是否一直对准相同细节。拖动圆点可微调。",
    ][n];
    $("mobileTip").textContent = ok
      ? $("step").textContent
      : "这张图已标记为待复核。";
    draw();
  }
  function issue(d) {
    if (motif()) {
      if (d.decision === "keep") {
        if (!own(names, d.label)) return "请先选择一个纹样类别。";
        if (!d.region.trim()) return "请点图标出纹样位置，或手动填写。";
      }
      return d.evidence.trim()
        ? ""
        : d.decision === "keep"
          ? "请填写馆方依据，或核对后引用题名。"
          : "请填写存疑或排除的理由。";
    }
    if (d.status !== "ok") return "";
    if (d.points.length !== 3)
      return `还需要点 ${3 - d.points.length} 个位置。`;
    if (!d.span.every((n) => Number.isSafeInteger(n) && n > 0))
      return "跨格数需填写正整数。";
    const [a, b] = vectors(d);
    const area = Math.abs(a[0] * b[1] - a[1] * b[0]);
    if (area < 1 || area < 0.01 * Math.hypot(...a) * Math.hypot(...b))
      return "三点重叠或接近直线，请把 B 移到相邻行。";
    if (d.color && !d.note.trim()) return "请在备注中说明颜色如何轮换。";
    return "";
  }
  function nextPending() {
    const n = limit() - first();
    for (let j = 1; j <= n; j++) {
      const k = first() + ((index - first() + j) % n);
      if (!saved(group().rows[k])) return k;
    }
    return -1;
  }
  function go(i) {
    show(i);
    if (matchMedia("(max-width: 900px)").matches)
      $("stage").scrollIntoView({ block: "start" });
  }
  function commit() {
    if (!loaded) return message("请先确认图片已正常显示。", true);
    const error = issue(draft);
    if (error) return message(error, true);
    if (!author) return signIn(saveValidated);
    saveValidated();
  }
  function saveValidated() {
    if (!saved(row)) {
      records[row.id] = {
        draft: clone(draft),
        saved: true,
        at: new Date().toISOString(),
      };
      write();
    }
    progress();
    const k = nextPending();
    if (k < 0) {
      const title =
        motif() && !supplement ? (page ? "备用图" : "首批") : tasks[task];
      $("finishTitle").textContent = `${title}已完成`;
      const unsure = batch().filter(
        (item) => records[item.id].draft.status !== "ok",
      ).length;
      $("finishText").textContent = supplement
        ? "请单独导出补采 CSV 供两人核对。请勿覆盖原批次的复核表。"
        : motif()
          ? "请导出 CSV，与另一位独立复核人的表一起核对。一致保留不足 150 张或缺类时，再切换到备用图。"
          : "请导出 JSONL。" +
            (unsure
              ? `${unsure} 张需要复核，仍保留在评测总数中。`
              : "请把文件交给评测人。");
      $("finished").showModal();
      message("本批已完成，请导出结果。");
    } else {
      go(k);
      message(
        transient
          ? "仅暂存内存，请下载备份。"
          : `上一张已保存 · 当前${records[row.id] ? "已恢复草稿" : "待标注"}`,
      );
    }
  }
  function confirmSwitch() {
    if (saving) {
      message("进度正在写入，完成后即可切换。", true);
      return false;
    }
    return (
      (!changedAsGuest && !transient) ||
      confirm(
        "当前进度还没有存到浏览器。离开会丢失，请先填写署名并下载备份。仍要离开吗？",
      )
    );
  }
  function signIn(callback) {
    afterSign = callback;
    $("author").value = author;
    $("nameError").textContent = "";
    $("start").textContent = callback ? "署名并继续" : "开始或继续";
    $("account").showModal();
    $("author").select();
  }
  $("signin").onsubmit = (e) => {
    e.preventDefault();
    const who = $("author")
      .value.trim()
      .normalize("NFKC")
      .replace(/^@+/, "")
      .trim();
    if (
      !who ||
      /^[=+\-']|claude|codex|gpt|gemini|qwen|模型|自动|\b(?:ai|llm)\b/i.test(
        who,
      )
    ) {
      $("nameError").textContent = "请填写本人的姓名或团队账号。";
      return;
    }
    if (who !== author) {
      const guest = changedAsGuest ? records : {},
        last = index;
      if (author && !confirmSwitch()) return;
      if (!openTask(task, page, who)) return;
      if (Object.keys(guest).length) {
        const overlaps = Object.keys(guest).some((id) => own(records, id));
        if (
          overlaps &&
          !confirm(
            "该署名已有同图记录。确定用刚填写的草稿替换吗？取消将保留原记录。",
          )
        ) {
          afterSign = null;
        } else {
          Object.assign(records, guest);
          write();
          show(last);
        }
      }
    }
    $("account").close();
    if (afterSign) afterSign();
  };
  // 坐标始终保留在工作图像素系，缩放仅改变显示尺寸。
  function vectors(d) {
    const [o, a, b] = d.points;
    return [a, b].map((p, i) => p.map((v, k) => (v - o[k]) / d.span[i]));
  }
  function resize() {
    if (!loaded) return;
    const stage = $("stage"),
      [w, h] = row.work;
    const s =
      zoom *
      Math.min((stage.clientWidth - 2) / w, (stage.clientHeight - 2) / h);
    $("paper").classList.toggle("zoomed", zoom > 1);
    $("paper").style.width = `${w * s}px`;
    $("paper").style.height = `${h * s}px`;
    $("scale").textContent = `${Math.round(zoom * 100)}%`;
    $("minus").disabled = zoom <= 1;
    $("plus").disabled = zoom >= 5;
    draw();
  }
  function magnify(f) {
    const el = $("stage"),
      x = (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
      y = (el.scrollTop + el.clientHeight / 2) / el.scrollHeight;
    zoom = Math.min(5, Math.max(1, f));
    resize();
    el.scrollLeft = x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = y * el.scrollHeight - el.clientHeight / 2;
  }
  function draw() {
    const svg = $("overlay");
    svg.replaceChildren();
    if (!loaded) return;
    const { width: w, height: h } = $("paper").getBoundingClientRect();
    const screen = (p) => [(p[0] * w) / row.work[0], (p[1] * h) / row.work[1]];
    const node = (tag, attrs, text = "") => {
      const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      el.textContent = text;
      svg.append(el);
    };
    if (motif()) {
      if (draft.decision !== "keep" || !draft.point) return;
      const [cx, cy] = screen(draft.point);
      node("circle", {
        cx,
        cy,
        r: 12,
        stroke: "var(--surface)",
        "stroke-width": 3,
        fill: "none",
      });
      node("circle", {
        cx,
        cy,
        r: 10,
        stroke: "var(--vermilion)",
        "stroke-width": 2,
        fill: "none",
      });
      node("circle", {
        cx,
        cy,
        r: 3,
        fill: "var(--vermilion)",
        stroke: "var(--surface)",
      });
      return;
    }
    if (draft.status !== "ok") return;
    const pts = draft.points.map(screen);
    if (
      pts.length === 3 &&
      $("grid").checked &&
      draft.span.every((n) => n > 0)
    ) {
      const [x, y] = pts[0],
        [a, b] = vectors(draft).map(screen);
      // 用每组直线的垂直间距确定跨度，避免近乎共线时生成过密网格。
      let path = "";
      const length = Math.hypot(w, h);
      for (const [u, v] of [
        [a, b],
        [b, a],
      ]) {
        const size = Math.hypot(...u);
        const step = Math.abs(u[0] * v[1] - u[1] * v[0]) / size;
        if (!(step > 2)) continue;
        const n = Math.min(500, Math.ceil(length / step));
        const dx = (length * u[0]) / size,
          dy = (length * u[1]) / size;
        for (let k = -n; k <= n; k++) {
          const px = x - (k * step * u[1]) / size,
            py = y + (k * step * u[0]) / size;
          path += `M${px - dx},${py - dy}l${2 * dx},${2 * dy}`;
        }
      }
      if (path) {
        node("path", {
          d: path,
          fill: "none",
          stroke: "var(--ink)",
          "stroke-width": 2.6,
          opacity: 0.5,
        });
        node("path", {
          d: path,
          fill: "none",
          stroke: "var(--surface)",
          "stroke-width": 1,
          opacity: 0.94,
        });
      }
    }
    pts.forEach(([x, y], i) => {
      const letter = "OAB"[i],
        color = `var(--${letter.toLowerCase()})`;
      if (i) {
        for (const [stroke, width] of [
          ["var(--surface)", 4],
          [color, 2],
        ]) {
          node("line", {
            x1: pts[0][0],
            y1: pts[0][1],
            x2: x,
            y2: y,
            stroke,
            "stroke-width": width,
          });
        }
      }
    });
    pts.forEach(([cx, cy], i) => {
      const letter = "OAB"[i],
        color = `var(--${letter.toLowerCase()})`;
      const x = cx + (cx > w - 36 ? -18 : 18),
        y = cy + (cy < 36 ? 18 : -18);
      node("circle", {
        cx,
        cy,
        r: 6,
        stroke: "var(--surface)",
        "stroke-width": 2,
        fill: color,
      });
      node("circle", { cx, cy, r: 1.6, fill: "var(--surface)" });
      node("circle", {
        cx: x,
        cy: y,
        r: 10,
        fill: color,
        stroke: "var(--surface)",
        "stroke-width": 1.5,
      });
      node(
        "text",
        {
          x,
          y: y + 4,
          "text-anchor": "middle",
          fill: "var(--surface)",
          "font-size": 12,
          "font-weight": 700,
        },
        letter,
      );
    });
  }
  function coord(e) {
    const r = $("paper").getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height].map(
      (v, i) =>
        Math.round(
          Math.max(0, Math.min(row.work[i] - 1, v * row.work[i])) * 100,
        ) / 100,
    );
  }
  $("paper").onpointerdown = (e) => {
    if (!loaded || e.button !== 0 || !e.isPrimary) return;
    const r = $("paper").getBoundingClientRect(),
      p = coord(e);
    const marker =
      motif() || draft.status !== "ok"
        ? -1
        : draft.points.findIndex(
            (q) =>
              Math.hypot(
                ((q[0] - p[0]) * r.width) / row.work[0],
                ((q[1] - p[1]) * r.height) / row.work[1],
              ) < (e.pointerType === "touch" ? 18 : 10),
          );
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: $("stage").scrollLeft,
      top: $("stage").scrollTop,
      marker,
      original: marker >= 0 ? draft.points[marker] : null,
    };
    $("paper").setPointerCapture?.(e.pointerId);
  };
  $("paper").onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    if (drag.marker >= 0) {
      draft.points[drag.marker] = coord(e);
      draw();
    } else {
      $("stage").scrollLeft = drag.left - dx;
      $("stage").scrollTop = drag.top - dy;
    }
  };
  $("paper").onpointercancel = (e) => {
    if (drag?.id !== e.pointerId) return;
    if (drag.original) draft.points[drag.marker] = drag.original;
    drag = null;
    draw();
  };
  $("paper").onpointerup = (e) => {
    if (drag?.id !== e.pointerId) return;
    const { marker, moved } = drag;
    drag = null;
    if (moved) {
      if (marker >= 0) dirty();
      return;
    }
    if (marker >= 0) return;
    const p = coord(e);
    if (motif()) {
      if (draft.decision !== "keep") return;
      draft.point = p;
      const col = Math.floor((p[0] / row.work[0]) * 3),
        line = Math.floor((p[1] / row.work[1]) * 3);
      draft.region = [
        "左上方",
        "上方",
        "右上方",
        "左侧",
        "中央",
        "右侧",
        "左下方",
        "下方",
        "右下方",
      ][line * 3 + col];
      $("region").value = draft.region;
      draw();
    } else {
      if (draft.status !== "ok") return;
      if (draft.points.length === 3)
        return message("三个点已齐，可拖动微调或撤销一点。");
      draft.points.push(p);
      updateSteps();
    }
    dirty();
  };
  // 进度备份独立于正式结果，恢复前核对批次、署名和每张图的几何范围。
  function validate(input) {
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw Error();
    const valid = new Map(group().rows.map((item) => [item.id, item]));
    for (const [id, rec] of Object.entries(input)) {
      const item = valid.get(id),
        d = rec.draft;
      const point = (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every((v, k) => Number.isFinite(v) && v >= 0 && v < item.work[k]);
      if (!item || !d || typeof rec.saved !== "boolean") throw Error();
      if (motif()) {
        if (
          !["keep", "unsure", "reject"].includes(d.decision) ||
          typeof d.label !== "string" ||
          (d.label !== "" && !own(names, d.label)) ||
          typeof d.region !== "string" ||
          typeof d.evidence !== "string" ||
          !(d.point === null || point(d.point))
        )
          throw Error();
      } else if (
        !["ok", "unsure", "none"].includes(d.status) ||
        !Array.isArray(d.points) ||
        d.points.length > 3 ||
        !d.points.every(point) ||
        !Array.isArray(d.span) ||
        d.span.length !== 2 ||
        !d.span.every(Number.isFinite) ||
        typeof d.note !== "string" ||
        typeof d.color !== "boolean"
      )
        throw Error();
      if (
        rec.saved &&
        (issue(d) ||
          typeof rec.at !== "string" ||
          !Number.isFinite(Date.parse(rec.at)))
      )
        throw Error();
    }
    return input;
  }
  function download(filename, text, type) {
    const link = document.createElement("a");
    link.download = filename;
    link.href = URL.createObjectURL(
      new Blob([text], { type: `${type};charset=utf-8` }),
    );
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 3000);
  }
  function cell(text) {
    const safe = /^[=+@-]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  }
  function exportResult() {
    const count = group().rows.filter(saved).length;
    if (!count)
      return message("请先保存至少一张。草稿可通过“备份”下载。", true);
    const file = fileStem();
    if (motif()) {
      const lines = ["id,reviewer,label_id,region,evidence,decision"];
      for (const item of group().rows) {
        const d = saved(item) ? records[item.id].draft : null,
          keep = d?.decision === "keep";
        lines.push(
          [
            item.id,
            d ? author : "",
            keep ? d.label : "",
            keep ? d.region.trim() : "",
            d ? d.evidence.trim() : "",
            d?.decision || "",
          ]
            .map(cell)
            .join(","),
        );
      }
      download(`${file}.csv`, `${lines.join("\n")}\n`, "text/csv");
    } else {
      const lines = group()
        .rows.filter(saved)
        .map((item) => {
          const { draft: d, at } = records[item.id];
          const rec = {
            set: task,
            id: item.id,
            work: item.work,
            status: d.status,
            annotator: author,
            labeled_at: at,
            note: d.note.trim(),
            color_varies: d.status === "ok" && d.color,
            tool: "eval/e3/guide.py",
          };
          if (d.status === "ok") {
            const [a, b] = vectors(d);
            Object.assign(rec, {
              origin: d.points[0],
              points: d.points,
              span: d.span,
              a,
              b,
            });
          }
          return JSON.stringify(rec);
        });
      download(
        `${file}.jsonl`,
        `${lines.join("\n")}\n`,
        "application/x-ndjson",
      );
    }
    message(`已请求导出 ${count} 张已保存的结果，草稿不计入。`);
  }
  $("pickFile").onclick = $("rescueFile").onclick = async () => {
    const key = storageKey();
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: `${fileStem()}-progress-${Date.now()}.json`,
        types: [
          {
            description: "标注进度",
            accept: { "application/json": [".json"] },
          },
        ],
      });
      if (key !== storageKey()) return;
      if ((await handle.getFile()).size) {
        alert(
          "请选择新文件，避免覆盖已有进度。继续上次的记录请先点“恢复备份”。",
        );
        return;
      }
      if (key !== storageKey()) return;
      files.set(key, { handle, pending: Promise.resolve() });
      $("backup").close();
      write();
    } catch (err) {
      if (err.name !== "AbortError")
        alert(
          "当前窗口不能创建进度文件。请先下载备份，使用独立浏览器打开页面。",
        );
    }
  };
  $("download").onclick = $("rescueBackup").onclick = () => {
    download(`${fileStem()}-backup.json`, backupText(), "application/json");
    $("backup").close();
  };
  $("import").onclick = () => $("upload").click();
  $("upload").onchange = async () => {
    const file = $("upload").files[0];
    if (!file) return;
    $("upload").value = "";
    try {
      if (file.size > 5e6) throw Error();
      const data = JSON.parse(await file.text());
      if (
        data.version !== 1 ||
        data.task !== task ||
        data.batch !== group().batch ||
        data.author !== author ||
        ![0, 1].includes(data.page) ||
        (!motif() && data.page)
      )
        throw Error();
      const restored = validate(data.records);
      if (!Object.keys(restored).length) throw Error();
      if (
        Object.keys(records).length &&
        !confirm(
          "要用备份中的 " +
            Object.keys(restored).length +
            " 条进度替换本任务现有记录吗？请先备份。",
        )
      )
        return;
      records = restored;
      page = data.page;
      $("batch").value = String(page);
      write();
      resume();
      $("backup").close();
      message("备份已恢复。");
    } catch {
      alert(
        "无法恢复。请确认是同一任务、同一批图片、同一署名下载的 JSON 备份。",
      );
    }
  };
  function choose(id, fn) {
    $(id).onclick = (e) => {
      if (e.target.tagName === "BUTTON") fn(e.target.value);
    };
  }
  buttons(
    "sets",
    Object.fromEntries(Object.keys(sets).map((k) => [k, tasks[k]])),
  );
  buttons("classes", names);
  choose("sets", (value) => {
    if (value !== task && confirmSwitch()) openTask(value);
  });
  $("batch").onchange = () => {
    const next = Number($("batch").value);
    if (changedAsGuest && !confirmSwitch()) {
      $("batch").value = String(page);
      return;
    }
    page = next;
    resume();
    write();
  };
  choose("decision", (value) => {
    if (draft.decision === value) return;
    if ((value === "keep") !== (draft.decision === "keep")) {
      draft.evidence = "";
      $("evidence").value = "";
    }
    draft.decision = value;
    updateDecision();
    dirty();
  });
  choose("classes", (value) => {
    if (draft.label === value) return;
    draft.label = value;
    selected("classes", value);
    dirty();
  });
  $("region").oninput = () => {
    draft.region = $("region").value;
    draft.point = null;
    draw();
    dirty();
  };
  $("allOver").onclick = () => {
    $("region").value = "铺满全图";
    $("region").oninput();
  };
  $("evidence").oninput = () => {
    draft.evidence = $("evidence").value;
    dirty();
  };
  function cite(text) {
    if (
      draft.evidence.trim() &&
      draft.evidence !== text &&
      !confirm("用馆方原文替换当前依据吗？")
    )
      return;
    $("evidence").value = text;
    $("evidence").oninput();
  }
  $("useTitle").onclick = () => cite(row.title);
  $("useExcerpt").onclick = () => cite(row.excerpt);
  choose("status", (value) => {
    if (draft.status === value) return;
    draft.status = value;
    updateSteps();
    dirty();
  });
  $("undo").onclick = () => {
    draft.points.pop();
    updateSteps();
    dirty();
  };
  $("clear").onclick = () => {
    draft.points = [];
    updateSteps();
    dirty();
  };
  $("grid").onchange = draw;
  $("note").oninput = () => {
    draft.note = $("note").value;
    dirty();
  };
  $("color").onchange = () => {
    draft.color = $("color").checked;
    dirty();
  };
  $("na").oninput = $("nb").oninput = () => {
    draft.span = [Number($("na").value), Number($("nb").value)];
    draw();
    dirty();
  };
  $("plus").onclick = () => magnify(zoom * 1.5);
  $("minus").onclick = () => magnify(zoom / 1.5);
  $("reset").onclick = () => magnify(1);
  $("profile").onclick = () => signIn(null);
  $("files").onclick = () => {
    const open = () => $("backup").showModal();
    if (!author) signIn(open);
    else open();
  };
  $("export").onclick = exportResult;
  $("finishExport").onclick = () => {
    $("finished").close();
    exportResult();
  };
  for (const el of document.querySelectorAll("[data-close]"))
    el.onclick = () => el.closest("dialog").close();
  $("save").onclick = commit;
  $("jump").onchange = () => go(Number($("jump").value));
  $("prev").onclick = () => go(index - 1);
  $("skip").onclick = () => go(index + 1 < limit() ? index + 1 : first());
  $("pending").onclick = () => {
    const i = nextPending();
    if (i >= 0) go(i);
  };
  document.addEventListener("keydown", (e) => {
    if (
      e.key === "Enter" &&
      (e.ctrlKey || e.metaKey) &&
      !e.repeat &&
      !e.isComposing &&
      !document.querySelector("dialog[open]")
    ) {
      e.preventDefault();
      commit();
    }
  });
  window.addEventListener("beforeunload", (e) => {
    if (changedAsGuest || transient || saving) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  window.addEventListener("resize", resize);
  async function start() {
    if ("indexedDB" in window) {
      document.body.inert = true;
      try {
        await storage.prepare();
      } finally {
        document.body.inert = false;
      }
    }
    let last;
    try {
      last = JSON.parse(storage.read(lastKey));
    } catch {}
    if (
      !last ||
      !own(sets, last.task) ||
      typeof last.author !== "string" ||
      !openTask(last.task, last.page === 1 ? 1 : 0, last.author)
    )
      openTask(task);
  }
  start();
})();
