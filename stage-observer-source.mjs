
import { readFileSync,writeFileSync } from 'node:fs';
const path=process.argv[2], old=process.argv[3], clean=process.argv[4];
function clip(src){
 const a=src.indexOf('    let badgeTimer = null;');
 const b=src.indexOf('    (function startBadges() {');
 const c=src.indexOf('    // ---- ',b);
 if(a<0||b<=a||c<=b)throw Error('Observer anchors missing');
 return src.slice(a,c);
}
writeFileSync(clean+'/cmd/LyraAudio/observer.js',clip(readFileSync(path,'utf8')),'utf8');
writeFileSync(clean+'/fixtures/baseline-observer.js',clip(readFileSync(old,'utf8')),'utf8');

