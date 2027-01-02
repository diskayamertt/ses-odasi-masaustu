import { cp, mkdir } from 'node:fs/promises';

const target = new URL('./hosted/', import.meta.url);
await mkdir(target, { recursive: true });
await cp(new URL('../fx-store.cjs', import.meta.url), new URL('./fx-store.cjs', target));
await cp(new URL('../server.mjs', import.meta.url), new URL('./server.mjs', target));
await cp(new URL('../okey.mjs', import.meta.url), new URL('./okey.mjs', target));
await cp(new URL('../public/', import.meta.url), new URL('./public/', target), { recursive: true });
