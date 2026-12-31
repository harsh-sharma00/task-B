import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createDesk} from '../src/server.ts'
import {catalog} from '../src/catalog.ts'
import {rank} from '../src/search.ts'

test('manual identifiers are local to each site',()=>{
  assert.equal(catalog('pier').length,24)
  assert.notEqual(catalog('pier')[1].body,catalog('ridge')[1].body)
})
test('specific query retrieves its source',()=>{
  assert.equal(rank(catalog('pier'),'orange crate')[0].card.id,'A17')
})
test('HTTP contracts',async t=>{
  const {server}=createDesk()
  server.listen(0,'127.0.0.1')
  t.after(()=>{server.close()})
  await once(server,'listening')
  const addr=server.address()
  assert.ok(addr && typeof addr!=='string')
  const get=(path:string)=>fetch('http://127.0.0.1:'+addr.port+'/api/'+path)
  assert.equal((await get('search?site=pier&q=%20')).status,400)
  assert.equal((await get('ask?site=pier&q=%20')).status,400)
  assert.equal((await get('ask?site=other&q=radio')).status,400)
  assert.equal((await get('board?site=other')).status,400)
  const search=await (await get('search?site=pier&q=orange%20crate')).json()
  assert.equal(search.hits[0].card.id,'A17')
  const board=await (await get('board?site=ridge')).json()
  assert.equal(board.items.length,24)
  assert.equal(board.items[0].inspections,14000)
  assert.equal(board.items[0].shelf,'ridge-01')
})

test('cache normalizes case and isolates depots', async t => {
  const {server, cacheStats} = createDesk()
  server.listen(0, '127.0.0.1')
  t.after(() => server.close())

  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')

  const get = (site: string, q: string) =>
    fetch(
      `http://127.0.0.1:${addr.port}/api/search?site=${site}&q=${encodeURIComponent(q)}`
    ).then(r => r.json())

  const pier = await get('pier', 'silver dock')
  const pierAgain = await get('pier', 'Silver Dock')

  assert.deepEqual(pierAgain, pier)

  const ridge = await get('ridge', 'silver dock')
  assert.notDeepEqual(ridge, pier)

  const ridgeAgain = await get('ridge', 'Silver Dock')
  assert.deepEqual(ridgeAgain, ridge)

  assert.deepEqual(cacheStats(), {
    size: 2,
    hits: 2,
    misses: 2,
    evictions: 0
  })
})

test('LRU cache evicts the least recently used entry', async t => {
  const {server, cacheStats} = createDesk()
  server.listen(0, '127.0.0.1')
  t.after(() => server.close())

  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')

  const get = (q: string) =>
    fetch(
      `http://127.0.0.1:${addr.port}/api/search?site=pier&q=${encodeURIComponent(q)}`
    )

  await get('orange crate')

  for (let i = 1; i <= 63; i++) {
    await get(`unique-query-${i}`)
  }

  // Refresh the oldest entry.
  await get('orange crate')

  // This creates entry number 65.
  await get('unique-query-64')

  // unique-query-1 should have been evicted.
  await get('unique-query-1')

  assert.deepEqual(cacheStats(), {
    size: 64,
    hits: 1,
    misses: 66,
    evictions: 2
  })
})

test('interleaved requests keep depot results isolated', async t => {
  const {server} = createDesk()
  server.listen(0, '127.0.0.1')
  t.after(() => server.close())

  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')

  const get = (site: string, q: string) =>
    fetch(
      `http://127.0.0.1:${addr.port}/api/search?site=${site}&q=${encodeURIComponent(q)}`
    ).then(r => r.json())

  const results = await Promise.all([
    get('pier', 'silver dock'),
    get('ridge', 'silver dock'),
    get('pier', 'orange crate'),
    get('ridge', 'orange crate')
  ])

  assert.ok(results[0].hits.every(
    (hit: any) => hit.card.site === 'pier'
  ))

  assert.ok(results[1].hits.every(
    (hit: any) => hit.card.site === 'ridge'
  ))

  assert.ok(results[2].hits.every(
    (hit: any) => hit.card.site === 'pier'
  ))

  assert.ok(results[3].hits.every(
    (hit: any) => hit.card.site === 'ridge'
  ))
})
