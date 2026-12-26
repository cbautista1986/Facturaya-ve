// Interactividad del Manual Ilustrado de FacturaYa Venezuela (CSP-safe: sin scripts inline en manual.html).
(() => {
  const dialogo = document.getElementById("visor-dialog");
  const visorImg = document.getElementById("visor-img");
  const visorCap = document.getElementById("visor-cap");
  const btnCerrarVisor = document.getElementById("visor-cerrar");
  const btnImprimir = document.getElementById("btn-imprimir");
  const inputBuscar = document.getElementById("buscar-capitulo");
  const btnLimpiar = document.getElementById("limpiar-filtro");
  const estadoFiltro = document.getElementById("estado-filtro");
  const capitulos = Array.from(document.querySelectorAll(".capitulo"));
  const tocLinks = Array.from(document.querySelectorAll(".toc-link"));

  function abrirVisor(src, alt, cap) {
    if (!dialogo || !visorImg || !visorCap) return;
    visorImg.src = src;
    visorImg.alt = alt || "Captura ampliada del manual";
    visorCap.textContent = cap || alt || "";
    if (typeof dialogo.showModal === "function") {
      dialogo.showModal();
    } else {
      dialogo.setAttribute("open", "");
    }
    btnCerrarVisor?.focus();
  }

  function cerrarVisor() {
    if (!dialogo) return;
    if (typeof dialogo.close === "function" && dialogo.open) {
      dialogo.close();
    } else {
      dialogo.removeAttribute("open");
    }
  }

  document.querySelectorAll("[data-zoom-img]").forEach((btn) => {
    btn.addEventListener("click", () => {
      abrirVisor(
        btn.getAttribute("data-zoom-img") || "",
        btn.getAttribute("data-zoom-alt") || "",
        btn.getAttribute("data-zoom-cap") || ""
      );
    });
  });

  btnCerrarVisor?.addEventListener("click", cerrarVisor);
  dialogo?.addEventListener("click", (e) => {
    if (e.target === dialogo) cerrarVisor();
  });

  btnImprimir?.addEventListener("click", () => {
    window.print();
  });

  function aplicarFiltro() {
    const q = (inputBuscar?.value || "").trim().toLowerCase();
    let visibles = 0;
    for (const cap of capitulos) {
      const texto = (cap.textContent || "").toLowerCase();
      const coincide = !q || texto.includes(q);
      cap.hidden = !coincide;
      if (coincide) visibles++;
    }
    if (btnLimpiar) btnLimpiar.hidden = !q;
    if (estadoFiltro) {
      estadoFiltro.textContent = q
        ? visibles
          ? `${visibles} capítulo(s) coinciden con «${inputBuscar.value.trim()}»`
          : `Sin coincidencias para «${inputBuscar.value.trim()}». Pruebe con otra palabra (ej: factura, IGTF, retención, BCV, respaldo).`
        : "";
    }
  }

  inputBuscar?.addEventListener("input", aplicarFiltro);
  btnLimpiar?.addEventListener("click", () => {
    if (inputBuscar) {
      inputBuscar.value = "";
      aplicarFiltro();
      inputBuscar.focus();
    }
  });

  if ("IntersectionObserver" in window && tocLinks.length && capitulos.length) {
    const mapLinks = new Map(
      tocLinks.map((a) => [(a.getAttribute("href") || "").replace(/^#/, ""), a])
    );
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const link = mapLinks.get(entry.target.id);
          if (!link) continue;
          tocLinks.forEach((l) => l.classList.remove("activo"));
          link.classList.add("activo");
        }
      },
      { rootMargin: "-18% 0px -68% 0px", threshold: 0.01 }
    );
    capitulos.forEach((cap) => observer.observe(cap));
  }
})();
