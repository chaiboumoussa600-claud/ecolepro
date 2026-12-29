// Menu sur téléphone
const menu = document.getElementById("menu"), liens = document.getElementById("liens");
menu.addEventListener("click", () => menu.setAttribute("aria-expanded", String(liens.classList.toggle("ouvert"))));
liens.addEventListener("click", (e) => { if (e.target.closest("a")) { liens.classList.remove("ouvert"); menu.setAttribute("aria-expanded", "false"); } });

// Pages du logiciel : on change l'image
const onglets = Array.from(document.querySelectorAll('[role="tab"]')), vue = document.getElementById("vue");
function montrer(t) {
    onglets.forEach((x) => { x.setAttribute("aria-selected", String(x === t)); x.tabIndex = x === t ? 0 : -1; });
    vue.setAttribute("aria-labelledby", t.id);
    const img = vue.querySelector("img");
    img.src = t.dataset.img; img.alt = "Page " + t.textContent + " du logiciel";
    vue.querySelector("figcaption").textContent = t.dataset.texte;
}
onglets.forEach((t, i) => {
    t.addEventListener("click", () => montrer(t));
    t.addEventListener("keydown", (e) => {
        const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (d) { const n = onglets[(i + d + onglets.length) % onglets.length]; n.focus(); montrer(n); }
    });
});
