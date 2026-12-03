import { describe, expect, test } from 'claude-code/testing'

import { failedTestsIn, failedTestsInReports, splitReports, stampOf } from '../hooks/failures'

describe('the failing tests a check names: from its own output first', () => {
  test('Gradle, with the line under it', () => {
    const out = 'CategoryUpdateTest > applyStopsWaitingForAnotherListUpdateAtItsDeadline FAILED\n    java.lang.AssertionError at CategoryUpdateTest.kt:330\n\n4484 tests completed, 1 failed'
    expect(failedTestsIn(out)).toEqual(['CategoryUpdateTest > applyStopsWaitingForAnotherListUpdateAtItsDeadline: java.lang.AssertionError at CategoryUpdateTest.kt:330'])
  })

  test('Maven, pytest, go, jest, vitest, bun and TAP', () => {
    expect(failedTestsIn('[ERROR] Failures: \n[ERROR]   CalculatorTest.testAdd:23 expected:<3> but was:<4>')).toEqual(['CalculatorTest.testAdd:23 expected:<3> but was:<4>'])
    expect(failedTestsIn('FAILED tests/test_reset.py::test_expiry - AssertionError: 3 != 4')).toEqual(['tests/test_reset.py::test_expiry: AssertionError: 3 != 4'])
    expect(failedTestsIn('--- FAIL: TestReset (0.00s)\n    reset_test.go:12: got 3')).toEqual(['TestReset'])
    expect(failedTestsIn('  ● reset › sends one email\n\n    expect(received).toBe(expected)')).toEqual(['reset › sends one email'])
    expect(failedTestsIn(' FAIL  src/reset.test.ts > reset > sends one email')).toEqual(['src/reset.test.ts > reset > sends one email'])
    expect(failedTestsIn('(fail) reset > sends one email [1.20ms]')).toEqual(['reset > sends one email'])
    expect(failedTestsIn('not ok 3 - reset sends one email')).toEqual(['reset sends one email'])
  })

  test('at most three, each once, cleaned and cut to 200 characters; nothing for a pass or plain errors', () => {
    const many = ['a', 'b', 'c', 'd', 'a'].map(name => `(fail) ${name}`).join('\n')
    expect(failedTestsIn(many)).toEqual(['a', 'b', 'c'])
    expect(failedTestsIn(`(fail) x\u001b[31m‮evil ${'y'.repeat(400)}`)[0]?.length).toBeLessThanOrEqual(200)
    expect(failedTestsIn(`(fail) x\u001b[31m‮evil`)[0]).not.toMatch(/[\u001b‮]/)
    expect(failedTestsIn('error: something broke\nexit 1')).toEqual([])
  })
})

describe('then from JUnit XML reports written since the check started', () => {
  const XML = `<?xml version="1.0"?>
<testsuite name="CategoryUpdateTest" tests="13" failures="1">
  <testcase name="applyWorks" classname="com.wize.CategoryUpdateTest" time="0.1"/>
  <testcase name="applyStops" classname="com.wize.CategoryUpdateTest" time="2.0">
    <failure message="java.lang.AssertionError: expected &lt;true&gt;&#10;second line" type="java.lang.AssertionError">java.lang.AssertionError: expected &lt;true&gt;
	at org.junit.Assert.fail(Assert.java:89)
	at com.wize.CategoryUpdateTest.applyStops(CategoryUpdateTest.kt:330)
</failure>
  </testcase>
  <testcase name="crashes" classname="com.wize.Other"><error message="boom"/></testcase>
</testsuite>`

  test('each failing or erroring test case: class.name, the first line of its message, and its own frame', () => {
    expect(failedTestsInReports([{ path: './app/build/test-results/TEST-x.xml', text: XML }])).toEqual([
      'com.wize.CategoryUpdateTest.applyStops: java.lang.AssertionError: expected <true> (at com.wize.CategoryUpdateTest.applyStops(CategoryUpdateTest.kt:330))',
      'com.wize.Other.crashes: boom',
    ])
  })

  test('the report stream splits by file; entities are not expanded beyond the five plain ones', () => {
    const stream = `@@devloop-report ./a/TEST-1.xml\n${XML}\n@@devloop-report ./b/TEST-2.xml\n<testsuite/>\n`
    expect(splitReports(stream).map(one => one.path)).toEqual(['./a/TEST-1.xml', './b/TEST-2.xml'])
    const bomb = '<!DOCTYPE x [<!ENTITY a "aaaa">]><testsuite><testcase name="t" classname="C"><failure message="&a;&a;"/></testcase></testsuite>'
    expect(failedTestsInReports([{ path: 'x', text: bomb }])).toEqual(['C.t: &a;&a;'])
  })

  test('a stamp for touch -t: UTC (the script runs touch with TZ=UTC0), one second before the start', () => {
    expect(stampOf(Date.UTC(2026, 11, 3, 9, 5, 7))).toBe('202612030905.06')
  })
})
