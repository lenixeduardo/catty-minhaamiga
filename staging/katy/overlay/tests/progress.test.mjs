import test from 'node:test';
import assert from 'node:assert/strict';
import { filterMemory, summarizeActivity, recommendPractice } from '../src/lib/catty/progress.ts';
import { getAccountData, saveLearningCorrection, clearLearningMemory } from '../src/lib/catty/account-data.ts';

const local = (year, month, day, hour = 10) => new Date(year, month - 1, day, hour).toISOString();
const session = ended_at => ({ ended_at });
const correction = (id, category, original = 'I go yesterday', corrected = 'I went yesterday') =>
  ({ id, category, original, corrected, created_at: local(2026, 12, 21) });

test('activity counts completed sessions by local date and includes empty days', () => {
  const now = new Date(2026, 11, 21, 20);
  const records = [session(local(2026,12,21)), session(local(2026,12,21,12)), session(local(2026,12,20)),
    session(local(2026,12,19)), session(local(2026,12,12)), session('not a date'), session(local(2026,12,22))];
  const seven = summarizeActivity(records, 7, now);
  assert.equal(seven.days.length, 7);
  assert.deepEqual(seven.days.map(day=>day.count), [0,0,0,0,1,1,2]);
  assert.equal(seven.total, 4);
  assert.equal(seven.streak, 3);
  assert.equal(summarizeActivity(records, 30, now).total, 5);
});

test('streak keeps yesterday but not older gaps; handles month/year and DST calendar boundaries', () => {
  const now = new Date(2027,0,1,12);
  assert.equal(summarizeActivity([session(local(2026,12,31)),session(local(2026,12,30))],7,now).streak, 2);
  assert.equal(summarizeActivity([session(local(2026,12,30))],7,now).streak, 0);
  const dst = new Date(2026,2,9,12);
  assert.equal(summarizeActivity([session(local(2026,3,9)),session(local(2026,3,8)),session(local(2026,3,7))],7,dst).streak,3);
  assert.equal(summarizeActivity([],30,now).total,0);
});

test('streak uses the entire completed history, not just the chart period', () => {
  const now = new Date(2026,11,21,20);
  const sessions = Array.from({length:42},(_,i)=>session(new Date(2026,11,21-i,10).toISOString()));
  assert.equal(summarizeActivity(sessions,7,now).streak,42);
  assert.equal(summarizeActivity(sessions,7,now).total,7);
});

test('memory search is accent/case insensitive, combines filters and handles empty results', () => {
  const memory = [correction('a','grammar'),correction('b','pronunciation','hello','hello'),correction('c','vocabulary','Cat','Kitten')];
  assert.deepEqual(filterMemory(memory,'GRAMATICA','all').map(x=>x.id),['a']);
  assert.deepEqual(filterMemory(memory,'  KITTEN ','vocabulary').map(x=>x.id),['c']);
  assert.deepEqual(filterMemory(memory,'hello','grammar'),[]);
  assert.equal(filterMemory(memory,'','all').length,3);
  assert.match(recommendPractice(memory,5),/gramática/);
  assert.match(recommendPractice([],0),/conversar/);
});

function mockClient(records) {
  const operations = [];
  const client = { from(table) {
    let action = 'read', owner, payload, from = 0, to = Infinity, completed = false;
    const q = {
      select(){return q;}, eq(column, value){if(column==='user_id')owner=value;return q;},
      not(column, operator, value){assert.deepEqual([column,operator,value],['ended_at','is',null]);completed=true;return q;},
      order(){return q;}, range(start,end){from=start;to=end;return q;}, maybeSingle(){return q;},
      insert(value){action='insert';payload=value;return q;}, delete(){action='delete';return q;},
      then(resolve,reject){
        operations.push({table,action,owner,payload,from,to});
        const result=()=>{
          if(action==='insert'){records[table].push({...payload,id:'new',created_at:local(2026,12,21)});return {data:null,error:null};}
          if(action==='delete'){records[table]=records[table].filter(row=>row.user_id!==owner);return {data:null,error:null};}
          const rows=records[table].filter(row=>row.user_id===owner&&(!completed||row.ended_at!==null));
          return {data:table==='catty_profiles'?rows[0]??null:rows.slice(from,to+1),error:null};
        };
        return Promise.resolve().then(result).then(resolve,reject);
      }
    };return q;
  }};
  return {client,operations};
}

test('account history pagination, save and deletion are scoped to the signed-in owner', async () => {
  const records = {
    catty_profiles:[{user_id:'a',level:'B2',tone:1},{user_id:'b',level:'A2',tone:0}],
    practice_sessions:[...Array.from({length:205},()=>({user_id:'a',ended_at:local(2026,12,21)})),{user_id:'a',ended_at:null},{user_id:'b',ended_at:local(2026,12,21)}],
    catty_learning_memory:[...Array.from({length:202},(_,i)=>({...correction(String(i),'grammar'),user_id:'a'})),{...correction('b','other'),user_id:'b'}],
  };
  const {client,operations}=mockClient(records);
  const a=await getAccountData(client,'a');assert.equal(a.sessionCount,205);assert.equal(a.memory.length,202);assert.equal(a.level,'B2');
  assert.ok(operations.every(op=>op.owner==='a'));
  assert.ok(operations.some(op=>op.table==='practice_sessions'&&op.from===200));
  await assert.rejects(saveLearningCorrection(client,'a',{original:' ',corrected:'valid',category:'grammar'}),/curta/);
  await saveLearningCorrection(client,'a',{original:' I see ',corrected:'I saw',category:'grammar'});
  assert.equal((await getAccountData(client,'a')).memory.length,203);
  await clearLearningMemory(client,'a');
  assert.equal((await getAccountData(client,'a')).memory.length,0);
  const b=await getAccountData(client,'b');assert.equal(b.memory.length,1);assert.equal(b.sessionCount,1);
});
