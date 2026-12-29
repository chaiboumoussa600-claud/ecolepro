/* =========================================================================
   ÉCOLEPRO — Configuration du client Supabase
========================================================================= */

const SUPABASE_URL = "https://ptfxehyspvzivsumiiiy.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB0ZnhlaHlzcHZ6aXZzdW1paWl5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODgzNDM5NTQsImV4cCI6MjEwMzkxOTk1NH0.rYXo2GTT5okJgPz92OK5LQzS3eHs-i_HPGm8lWEH74E";

// Hors connexion : si offline-db.js est chargé (pages de l'application), le client
// est enveloppé pour lire la copie locale et mettre les envois en attente.
const ecoleProClient = window.EcoleProOffline
    ? window.EcoleProOffline.wrap(window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY))
    : window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
