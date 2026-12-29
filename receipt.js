/* =========================================================================
   ÉCOLEPRO — receipt.js
   Reçu imprimable d'un paiement scolaire : receipt.html?id=...
   (&new=1 juste après l'enregistrement : ouvre directement l'impression)
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    const params = new URLSearchParams(window.location.search);
    const paymentId = params.get("id");
    const esc = schoolEscape;

    if (!paymentId) { window.location.href = "payments.html"; return; }

    const { data: sessionData } = await ecoleProClient.auth.getSession();
    if (!sessionData.session) { window.location.href = "login.html"; return; }

    function fail(message) {
        document.getElementById("rLoading").innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> ' + esc(message);
    }

    /* =========================================
       MONTANT EN LETTRES (français, ex. 45 500 -> "quarante-cinq mille cinq cents")
    ========================================= */

    const UNITS = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix",
        "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf"];
    const TENS = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];

    function below100(n) {
        if (n < 20) return UNITS[n];
        const t = Math.floor(n / 10), u = n % 10;
        if (t === 7 || t === 9) {
            // 70-79 et 90-99 : soixante-dix, quatre-vingt-onze...
            return TENS[t] + (t === 7 && u === 1 ? " et " : "-") + UNITS[10 + u];
        }
        if (u === 0) return TENS[t] + (t === 8 ? "s" : "");
        if (u === 1 && t !== 8) return TENS[t] + " et un";
        return TENS[t] + "-" + UNITS[u];
    }

    function below1000(n) {
        const h = Math.floor(n / 100), r = n % 100;
        let out = "";
        if (h > 0) out = (h > 1 ? UNITS[h] + " " : "") + "cent" + (h > 1 && r === 0 ? "s" : "");
        if (r > 0) out += (out ? " " : "") + below100(r);
        return out;
    }

    function numberToWords(n) {
        n = Math.round(n);
        if (n === 0) return "zéro";
        const parts = [];
        const billions = Math.floor(n / 1e9), millions = Math.floor(n % 1e9 / 1e6), thousands = Math.floor(n % 1e6 / 1000), rest = n % 1000;
        if (billions) parts.push(below1000(billions) + " milliard" + (billions > 1 ? "s" : ""));
        if (millions) parts.push(below1000(millions) + " million" + (millions > 1 ? "s" : ""));
        // "mille" est invariable, et "cent" / "vingt" ne prennent pas de s devant "mille"
        if (thousands) parts.push(thousands === 1 ? "mille" : below1000(thousands).replace(/(cent|vingt)s$/, "$1") + " mille");
        if (rest) parts.push(below1000(rest));
        return parts.join(" ");
    }

    /* =========================================
       CHARGEMENT
    ========================================= */

    const { data: payment, error } = await ecoleProClient
        .from("school_payments")
        .select("*, students(first_name, last_name, matricule, class_name), schools(name, city, country, phone)")
        .eq("id", paymentId)
        .single();

    if (error || !payment) { fail("Reçu introuvable, ou vous n'avez pas accès à ce paiement."); return; }

    // Reste à payer sur le frais concerné (tous paiements valides de l'élève pour ce frais)
    let balanceText = null;
    if (payment.fee_id) {
        const [feeRes, paidRes] = await Promise.all([
            ecoleProClient.from("fees").select("amount").eq("id", payment.fee_id).maybeSingle(),
            ecoleProClient.from("school_payments").select("amount").eq("student_id", payment.student_id).eq("fee_id", payment.fee_id).eq("status", "valide")
        ]);
        if (feeRes.data && !paidRes.error) {
            const paid = (paidRes.data || []).reduce(function (s, p) { return s + (parseFloat(p.amount) || 0); }, 0);
            const balance = Math.max(0, parseFloat(feeRes.data.amount) - paid);
            balanceText = balance > 0 ? schoolFormatMoney(balance) : "Soldé";
        }
    }

    /* =========================================
       AFFICHAGE
    ========================================= */

    const school = payment.schools || {};
    const student = payment.students || {};

    function setText(id, value) { document.getElementById(id).textContent = value == null || value === "" ? "—" : value; }
    function toggleRow(id, visible) { document.getElementById(id).style.display = visible ? "" : "none"; }

    setText("rSchoolName", school.name || "École");
    setText("rSchoolMeta", [school.city, school.country, school.phone].filter(Boolean).join(" · "));
    setText("rNumber", "N° " + payment.receipt_number);
    setText("rAmount", schoolFormatMoney(payment.amount));
    const words = numberToWords(parseFloat(payment.amount) || 0);
    setText("rAmountWords", words.charAt(0).toUpperCase() + words.slice(1) + " francs CFA");
    setText("rStudent", schoolFullName(student));
    setText("rMatricule", student.matricule);
    setText("rClass", payment.class_name || student.class_name);
    setText("rFee", payment.fee_name || "Versement libre");
    setText("rDate", schoolFormatDate(payment.paid_at));
    setText("rMethod", SCHOOL_PAYMENT_METHODS[payment.method] || payment.method);
    setText("rReference", payment.reference);
    setText("rPayer", payment.payer_name);
    setText("rBalance", balanceText);
    setText("rNote", payment.note);
    setText("rRecordedBy", (payment.recorded_by_name || "—") + " — le " + new Date(payment.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }));

    toggleRow("rReferenceRow", !!payment.reference);
    toggleRow("rPayerRow", !!payment.payer_name);
    toggleRow("rBalanceRow", !!balanceText);
    toggleRow("rNoteRow", !!payment.note);

    if (payment.status === "annule") {
        const stamp = document.getElementById("rCancelled");
        stamp.style.display = "block";
        stamp.textContent = "Paiement annulé" +
            (payment.cancelled_at ? " le " + schoolFormatDate(payment.cancelled_at) : "") +
            (payment.cancel_reason ? " — " + payment.cancel_reason : "");
    }

    document.title = "Reçu " + payment.receipt_number + " - ÉcolePro";
    document.getElementById("rLoading").style.display = "none";
    document.getElementById("bContent").style.display = "block";

    document.getElementById("printBtn").addEventListener("click", function () { window.print(); });

    if (params.get("new") === "1") {
        document.getElementById("rNewInfo").style.display = "inline-flex";
        setTimeout(function () { window.print(); }, 400);
    }

});
