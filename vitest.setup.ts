import '@testing-library/jest-dom/vitest';
import { setRuntimeConfig } from '@/lib/runtime-config';

// The app is read-only until config.json says otherwise; tests cover the editor by default.
setRuntimeConfig({ readOnly: false, loadFailed: false });
