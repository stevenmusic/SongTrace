import assert from 'node:assert/strict';
import {arrangeGuitarTab} from '../js/arrange/guitar-tab.js';
const line=(ps,d=1)=>ps.map((p,i)=>({p,s:i*d,d}));
const open=[64,59,55,50,45,40];
const a=arrangeGuitarTab(line([64,66,64]));
assert.deepEqual(a.map(x=>x.technique),[null,'hammer-on','pull-off']);
assert.deepEqual(a.map(x=>x.finger),[0,2,0]);
const b=arrangeGuitarTab(line([80,84],2));
assert.equal(b[1].technique,'slide');
assert.equal(b[1].string,b[0].string);
assert.equal(b[1].finger,b[0].finger);
assert.equal(arrangeGuitarTab(line([80,84],2),{techniques:false})[1].technique,null);
const c=arrangeGuitarTab([{s:0,d:1,p:65},{s:2,d:1,p:67},{s:3,d:1,p:67}]);
assert(c.every(x=>x.technique===null));
const range=arrangeGuitarTab(line(Array.from({length:47},(_,i)=>39+i)));
for(const x of range) {
 if(x.p<40||x.p>84)assert(x.unplayable);
 else {assert(!x.unplayable);assert.equal(open[x.string-1]+x.fret,x.p);
 assert.equal(x.finger,x.fret?x.fret-x.position+1:0);assert(x.finger>=0&&x.finger<=4);}
}
const src=[{s:5,d:1,p:67,x:'kept'},{s:0,d:4,p:65},{s:2,d:2,p:66}];
const dst=arrangeGuitarTab(src);
assert.equal(dst[2].reason,'overlap');
assert.deepEqual(dst.map(({s,d,p})=>({s,d,p})),src.map(({s,d,p})=>({s,d,p})));
assert.equal(dst[0].x,'kept');
console.log('PASS guitar TAB: pitch/time, finger feasibility, hammer/pull/slide, rest, repeat and overlap');
