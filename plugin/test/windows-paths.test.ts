import { test } from 'node:test'
import assert from 'node:assert/strict'
import { folderName } from '../src/screens.ts'

test('a folder of a Windows PC shows its last part, as on macOS and Linux', () => {
  assert.equal(folderName('/home/me/work/shop'), 'shop')
  assert.equal(folderName('C:\\Users\\me\\work\\shop'), 'shop')
  assert.equal(folderName('C:/Users/me/work/shop/'), 'shop')
})
