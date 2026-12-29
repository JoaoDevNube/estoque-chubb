import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

// supabase-js é carregado via <script> UMD no index.html, expondo window.supabase
export const supa = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true }
});
