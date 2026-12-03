import { describe, expect, it } from 'vitest'

// Node >= 25 defines a global `localStorage` that is undefined unless
// --localstorage-file is given, and Vitest then keeps it instead of jsdom's.
describe('unit test environment', () => {
  it('provides a working localStorage', () => {
    localStorage.setItem('cyweb-env-check', '1')
    expect(localStorage.getItem('cyweb-env-check')).toBe('1')
    localStorage.clear()
  })
})
