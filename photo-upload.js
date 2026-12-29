/* =========================================================================
   ÉCOLEPRO — photo-upload.js
   Utilitaire partagé pour les photos de profil (élèves et enseignants) :
   redimensionne en carré, convertit en WebP, envoie vers Supabase Storage.
   Inclure ce script après supabase-client.js sur toute page qui en a besoin.
========================================================================= */

/**
 * Recadre une image en carré (centré) et la redimensionne, puis la
 * convertit en WebP compressé. Tout se passe dans le navigateur, avant
 * l'envoi — rien de volumineux ne part vers Supabase.
 */
function ecoleProProcessImageToWebP(file, maxSize) {
    return new Promise(function (resolve, reject) {
        if (!file || !file.type || file.type.indexOf("image/") !== 0) {
            reject(new Error("Le fichier choisi n'est pas une image."));
            return;
        }

        const reader = new FileReader();
        reader.onerror = function () { reject(new Error("Lecture du fichier impossible.")); };
        reader.onload = function (e) {
            const img = new Image();
            img.onerror = function () { reject(new Error("Image invalide ou corrompue.")); };
            img.onload = function () {
                const canvas = document.createElement("canvas");
                canvas.width = maxSize;
                canvas.height = maxSize;
                const ctx = canvas.getContext("2d");

                // Recadrage centré en carré, quelle que soit la forme d'origine
                const minDim = Math.min(img.width, img.height);
                const sx = (img.width - minDim) / 2;
                const sy = (img.height - minDim) / 2;
                ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, maxSize, maxSize);

                canvas.toBlob(function (blob) {
                    if (blob) resolve(blob);
                    else reject(new Error("La conversion de l'image a échoué."));
                }, "image/webp", 0.85);
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

/**
 * Traite puis envoie une photo de profil vers Supabase Storage.
 * entityType : "students" ou "teachers"
 * Retourne l'URL publique (avec un paramètre anti-cache) en cas de succès.
 */
async function ecoleProUploadProfilePhoto(supabaseClient, entityType, schoolId, entityId, file) {
    if (file.size > 12 * 1024 * 1024) {
        throw new Error("Image trop lourde (max 12 Mo avant compression).");
    }

    const blob = await ecoleProProcessImageToWebP(file, 400);
    const path = entityType + "/" + schoolId + "/" + entityId + ".webp";

    const { error: uploadError } = await supabaseClient.storage
        .from("avatars")
        .upload(path, blob, { upsert: true, contentType: "image/webp" });

    if (uploadError) throw uploadError;

    const { data } = supabaseClient.storage.from("avatars").getPublicUrl(path);
    return data.publicUrl + "?t=" + Date.now();
}

/**
 * Supprime la photo de profil d'un élève ou d'un enseignant dans Supabase Storage.
 * Ne lève pas d'erreur si la suppression échoue : le fichier orphelin sera
 * simplement écrasé au prochain envoi (même chemin).
 */
async function ecoleProDeleteProfilePhoto(supabaseClient, entityType, schoolId, entityId) {
    const path = entityType + "/" + schoolId + "/" + entityId + ".webp";
    const { error } = await supabaseClient.storage.from("avatars").remove([path]);
    if (error) console.warn("Suppression de la photo impossible :", error.message);
}
