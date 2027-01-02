'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');

// Tek bir Sedir sunucusu için sınırlı, atomik dosya deposu. Anahtar ve dosya adları loglanmaz.
module.exports = function createStore(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const identity = path.join(dir, 'instance');
  if (!fs.existsSync(identity)) fs.writeFileSync(identity, randomBytes(24).toString('hex'), {flag:'wx', mode:0o600});
  const scope = fs.readFileSync(identity, 'utf8');
  const used = new Map();
  for (const file of fs.readdirSync(dir)) {
    if (/^[a-f0-9]{64}-[a-f0-9]{32}\.fx$/.test(file)) used.set(file,fs.statSync(path.join(dir,file)).size);
  }
  const fail = (message,status=400) => { throw Object.assign(new Error(message),{status}); };
  return ({op,key,id,label,data}) => {
    if (op === 'info') return {scope};
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) fail('Geçersiz profil.');
    const prefix = createHash('sha256').update(key).digest('hex') + '-';
    const items = [...used.keys()].filter(file => file.startsWith(prefix));
    if (op === 'list') return {items: items.map(file => {
      const fd = fs.openSync(path.join(dir,file),'r');
      try {
        const line = Buffer.alloc(1024);
        fs.readSync(fd,line,0,line.length,0);
        return {id:file.slice(prefix.length,-3), label:line.toString().split('\n')[0]};
      } finally {fs.closeSync(fd);}
    })};
    if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) fail('Geçersiz efekt.');
    const file = prefix + id + '.fx', target = path.join(dir,file);
    if (op === 'add') {
      if (items.length >= 16) fail('Panel dolu. Bir efekt silerek yer aç.');
      if (used.has(file)) fail('Efekt zaten kayıtlı.',409);
      if ([label,data].some(v => typeof v !== 'string' || !v.length || !/^[a-zA-Z0-9+/=]+$/.test(v)) ||
          label.length > 900 || data.length > 1100000) fail('Geçersiz efekt dosyası.');
      const payload = label + '\n' + data;
      if (used.size >= 4096 || [...used.values()].reduce((sum,v)=>sum+v,payload.length) > 512*1024*1024) fail('Sunucu efekt alanı dolu.',507);
      const temp = target + '.tmp';
      fs.writeFileSync(temp,payload,{mode:0o600});
      fs.renameSync(temp,target);
      used.set(file,payload.length);
      return {ok:true};
    }
    if (!used.has(file)) fail('Efekt bulunamadı.',404);
    if (op === 'get') return {data:fs.readFileSync(target,'utf8').split('\n')[1]};
    if (op === 'delete') {
      fs.unlinkSync(target);
      used.delete(file);
      return {ok:true};
    }
    fail('Geçersiz efekt işlemi.');
  };
};
