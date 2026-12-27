/**
 * Every function in the registry, through a workbook (so references, ranges and coercions are the real ones).
 * `calc(formula, cells)` types the cells into Sheet1, then the formula into Z1000, and answers its value.
 */
import { describe, expect, it } from 'vitest';
import { dateToSerial } from './format.ts';
import { functionNames, FUNCTIONS, getFunction } from './functions/index.ts';
import { isSheetError, sheetError, type CellValue, type SheetErrorCode } from './values.ts';
import { Workbook } from './workbook.ts';
import { parseAddress } from './address.ts';

const NOW = new Date(Date.UTC(2026, 9, 16, 15, 30, 0));

function calc(formula: string, cells: Readonly<Record<string, string>> = {}): CellValue {
  const book = new Workbook({ now: () => NOW });
  book.addSheet('s1', 'Sheet1');
  book.addSheet('s2', 'Sheet2');
  const changes = Object.entries(cells).map(([address, input]) => {
    const [sheet, local] = address.includes('!') ? address.split('!') : ['Sheet1', address];
    const at = parseAddress(local ?? '');
    if (at === null) throw new Error(`bad address ${address}`);
    return { sheetId: sheet === 'Sheet2' ? 's2' : 's1', row: at.row, col: at.col, input };
  });
  book.setCells([...changes, { sheetId: 's1', row: 999, col: 25, input: `=${formula}` }]);
  return book.value('s1', 999, 25);
}

const err = (code: SheetErrorCode): CellValue => sheetError(code);

const TABLE = {
  A1: 'Fruit',
  B1: 'Qty',
  C1: 'Price',
  A2: 'apple',
  B2: '10',
  C2: '0.5',
  A3: 'banana',
  B3: '5',
  C3: '0.25',
  A4: 'cherry',
  B4: '20',
  C4: '2',
  A5: 'apricot',
  B5: '0',
  C5: '1.5',
} as const;

describe('the registry', () => {
  it('has at least 60 functions, each with a summary and sane argument counts', () => {
    expect(FUNCTIONS.size).toBeGreaterThanOrEqual(60);
    for (const spec of FUNCTIONS.values()) {
      expect(spec.name).toBe(spec.name.toUpperCase());
      expect(spec.summary.length).toBeGreaterThan(5);
      expect(spec.minArgs).toBeLessThanOrEqual(spec.maxArgs);
    }
    expect(functionNames()).toEqual([...functionNames()].sort());
    expect(getFunction('sum')?.name).toBe('SUM');
    expect(getFunction('NOPE')).toBeUndefined();
  });

  it('answers #NAME? for an unknown function and #VALUE! for a wrong argument count', () => {
    expect(calc('NOPE(1)')).toEqual(err('#NAME?'));
    expect(calc('ABS()')).toEqual(err('#VALUE!'));
    expect(calc('ABS(1,2)')).toEqual(err('#VALUE!'));
    expect(calc('foo+1')).toEqual(err('#NAME?'));
  });
});

describe('maths', () => {
  it('SUM, AVERAGE, MIN, MAX, PRODUCT, MEDIAN', () => {
    expect(calc('SUM(B2:B5)', TABLE)).toBe(35);
    expect(calc('SUM(1,2,"3",TRUE)')).toBe(7);
    expect(calc('SUM(A1:C5)', TABLE)).toBe(39.25);
    expect(calc('SUM(A1)', { A1: '3' })).toBe(3);
    expect(calc('SUM(A1)', { A1: "'3" })).toBe(0);
    expect(calc('SUM("x")')).toEqual(err('#VALUE!'));
    expect(calc('SUM(A1:A2)', { A1: '1', A2: '=1/0' })).toEqual(err('#DIV/0!'));
    expect(calc('AVERAGE(B2:B5)', TABLE)).toBe(8.75);
    expect(calc('AVERAGE(A1:A3)', TABLE)).toEqual(err('#DIV/0!'));
    expect(calc('MIN(B2:B5)', TABLE)).toBe(0);
    expect(calc('MAX(B2:B5,30)', TABLE)).toBe(30);
    expect(calc('MAX(A1:A2)', TABLE)).toBe(0);
    expect(calc('PRODUCT(2,3,4)')).toBe(24);
    expect(calc('MEDIAN(5,1,3)')).toBe(3);
    expect(calc('MEDIAN(4,1,3,2)')).toBe(2.5);
    expect(calc('MEDIAN(A1)', { A1: 'x' })).toEqual(err('#NUM!'));
  });

  it('COUNT, COUNTA, COUNTBLANK', () => {
    expect(calc('COUNT(A1:C5)', TABLE)).toBe(8);
    expect(calc('COUNT(1,"2","x",TRUE)')).toBe(3);
    expect(calc('COUNT(A1:A2)', { A1: '=1/0', A2: '1' })).toBe(1);
    expect(calc('COUNTA(A1:C5)', TABLE)).toBe(15);
    expect(calc('COUNTA(A1:A9)', TABLE)).toBe(5);
    expect(calc('COUNTBLANK(A1:A9)', TABLE)).toBe(4);
    expect(calc('COUNTBLANK(A1:A2)', { A1: '=""' })).toBe(2);
    expect(calc('COUNTBLANK(5)')).toEqual(err('#VALUE!'));
  });

  it('COUNTIF with numbers, operators, text and wildcards', () => {
    expect(calc('COUNTIF(B2:B5,">5")', TABLE)).toBe(2);
    expect(calc('COUNTIF(B2:B5,"<=5")', TABLE)).toBe(2);
    expect(calc('COUNTIF(B2:B5,10)', TABLE)).toBe(1);
    expect(calc('COUNTIF(B2:B5,"<>0")', TABLE)).toBe(3);
    expect(calc('COUNTIF(A2:A5,"apple")', TABLE)).toBe(1);
    expect(calc('COUNTIF(A2:A5,"APPLE")', TABLE)).toBe(1);
    expect(calc('COUNTIF(A2:A5,"a*")', TABLE)).toBe(2);
    expect(calc('COUNTIF(A2:A5,"?????")', TABLE)).toBe(1);
    expect(calc('COUNTIF(A2:A5,"<>apple")', TABLE)).toBe(3);
    expect(calc('COUNTIF(A2:A5,">b")', TABLE)).toBe(2);
    expect(calc('COUNTIF(A1:A9,"")', TABLE)).toBe(4);
    expect(calc('COUNTIF(A1:A9,"<>")', TABLE)).toBe(5);
    expect(calc('COUNTIF(A1:A3,"~*")', { A1: '*', A2: 'x', A3: '*' })).toBe(2);
    expect(calc('COUNTIF(A1:A3,TRUE)', { A1: 'TRUE', A2: 'FALSE', A3: 'TRUE' })).toBe(2);
    expect(calc('COUNTIF(5,">1")')).toEqual(err('#VALUE!'));
  });

  it('COUNTIFS, SUMIF, SUMIFS, AVERAGEIF, AVERAGEIFS', () => {
    expect(calc('COUNTIFS(A2:A5,"a*",B2:B5,">0")', TABLE)).toBe(1);
    expect(calc('COUNTIFS(A2:A5,"a*",B2:B4,">0")', TABLE)).toEqual(err('#VALUE!'));
    expect(calc('SUMIF(B2:B5,">5")', TABLE)).toBe(30);
    expect(calc('SUMIF(A2:A5,"a*",B2:B5)', TABLE)).toBe(10);
    expect(calc('SUMIFS(B2:B5,A2:A5,"a*",C2:C5,">1")', TABLE)).toBe(0);
    expect(calc('SUMIFS(C2:C5,A2:A5,"<>banana",B2:B5,">=10")', TABLE)).toBe(2.5);
    expect(calc('SUMIFS(C2:C4,A2:A5,"x")', TABLE)).toEqual(err('#VALUE!'));
    expect(calc('AVERAGEIF(A2:A5,"a*",C2:C5)', TABLE)).toBe(1);
    expect(calc('AVERAGEIF(A2:A5,"zzz",C2:C5)', TABLE)).toEqual(err('#DIV/0!'));
    expect(calc('AVERAGEIFS(B2:B5,C2:C5,"<1")', TABLE)).toBe(7.5);
  });

  it('rounding', () => {
    expect(calc('ROUND(2.5,0)')).toBe(3);
    expect(calc('ROUND(-2.5,0)')).toBe(-3);
    expect(calc('ROUND(2.675,2)')).toBe(2.68);
    expect(calc('ROUND(1234.5678,-2)')).toBe(1200);
    expect(calc('ROUND(1.005,2)')).toBe(1.01);
    expect(calc('ROUND(3.7)')).toBe(4);
    expect(calc('ROUNDUP(3.2,0)')).toBe(4);
    expect(calc('ROUNDUP(-3.2,0)')).toBe(-4);
    expect(calc('ROUNDUP(3.14159,3)')).toBe(3.142);
    expect(calc('ROUNDDOWN(3.9,0)')).toBe(3);
    expect(calc('ROUNDDOWN(-3.9,0)')).toBe(-3);
    expect(calc('ROUNDDOWN(1234,-2)')).toBe(1200);
    expect(calc('ROUND("x",1)')).toEqual(err('#VALUE!'));
  });

  it('ABS, INT, MOD, POWER, SQRT, SIGN, EXP, LN, LOG10, PI', () => {
    expect(calc('ABS(-4)')).toBe(4);
    expect(calc('INT(-3.5)')).toBe(-4);
    expect(calc('INT(3.9)')).toBe(3);
    expect(calc('MOD(10,3)')).toBe(1);
    expect(calc('MOD(-10,3)')).toBe(2);
    expect(calc('MOD(10,-3)')).toBe(-2);
    expect(calc('MOD(1,0)')).toEqual(err('#DIV/0!'));
    expect(calc('POWER(2,10)')).toBe(1024);
    expect(calc('POWER(0,-1)')).toEqual(err('#DIV/0!'));
    expect(calc('POWER(-8,0.5)')).toEqual(err('#NUM!'));
    expect(calc('SQRT(16)')).toBe(4);
    expect(calc('SQRT(-1)')).toEqual(err('#NUM!'));
    expect(calc('SIGN(-2)')).toBe(-1);
    expect(calc('SIGN(0)')).toBe(0);
    expect(calc('EXP(0)')).toBe(1);
    expect(calc('EXP(1000)')).toEqual(err('#NUM!'));
    expect(calc('LN(1)')).toBe(0);
    expect(calc('LN(0)')).toEqual(err('#NUM!'));
    expect(calc('LOG10(1000)')).toBe(3);
    expect(calc('LOG10(-1)')).toEqual(err('#NUM!'));
    expect(calc('PI()')).toBeCloseTo(3.14159265, 7);
  });

  it('CEILING and FLOOR', () => {
    expect(calc('CEILING(2.1)')).toBe(3);
    expect(calc('CEILING(4.42,0.05)')).toBe(4.45);
    expect(calc('CEILING(-2.5,-2)')).toBe(-4);
    expect(calc('CEILING(2.5,-1)')).toEqual(err('#NUM!'));
    expect(calc('FLOOR(2.9)')).toBe(2);
    expect(calc('FLOOR(4.47,0.05)')).toBe(4.45);
    expect(calc('FLOOR(1,0)')).toEqual(err('#DIV/0!'));
  });
});

describe('logic', () => {
  it('IF short-circuits and defaults', () => {
    expect(calc('IF(A1>5,"big","small")', { A1: '10' })).toBe('big');
    expect(calc('IF(A1>5,"big","small")', { A1: '1' })).toBe('small');
    expect(calc('IF(TRUE,1/1,1/0)')).toBe(1);
    expect(calc('IF(FALSE,1/0,2)')).toBe(2);
    expect(calc('IF(FALSE,1)')).toBe(false);
    expect(calc('IF(TRUE,)')).toBe(0);
    expect(calc('IF("x",1,2)')).toEqual(err('#VALUE!'));
    expect(calc('IF(1/0,1,2)')).toEqual(err('#DIV/0!'));
    expect(calc('IF(A1,"yes","no")')).toBe('no');
  });

  it('IFS', () => {
    expect(calc('IFS(A1>90,"A",A1>80,"B",TRUE,"C")', { A1: '85' })).toBe('B');
    expect(calc('IFS(A1>90,"A")', { A1: '1' })).toEqual(err('#N/A'));
    expect(calc('IFS(TRUE,1,FALSE)')).toEqual(err('#VALUE!'));
  });

  it('AND, OR, XOR, NOT', () => {
    expect(calc('AND(TRUE,1,A1:A2)', { A1: 'TRUE', A2: 'x' })).toBe(true);
    expect(calc('AND(TRUE,0)')).toBe(false);
    expect(calc('OR(FALSE,0,A1)', { A1: '1' })).toBe(true);
    expect(calc('OR(FALSE)')).toBe(false);
    expect(calc('OR(A1:A2)', { A1: 'x' })).toEqual(err('#VALUE!'));
    expect(calc('AND("x")')).toEqual(err('#VALUE!'));
    expect(calc('XOR(TRUE,TRUE,TRUE)')).toBe(true);
    expect(calc('XOR(TRUE,TRUE)')).toBe(false);
    expect(calc('NOT(TRUE)')).toBe(false);
    expect(calc('NOT(0)')).toBe(true);
    expect(calc('NOT("x")')).toEqual(err('#VALUE!'));
  });

  it('IFERROR, IFNA', () => {
    expect(calc('IFERROR(1/0,"oops")')).toBe('oops');
    expect(calc('IFERROR(4,"oops")')).toBe(4);
    expect(calc('IFERROR(A1,"none")')).toBe(0);
    expect(calc('IFNA(NA(),"missing")')).toBe('missing');
    expect(calc('IFNA(1/0,"missing")')).toEqual(err('#DIV/0!'));
    expect(calc('IFNA(VLOOKUP("zzz",A2:B5,2,FALSE),0)', TABLE)).toBe(0);
  });

  it('SWITCH, TRUE, FALSE', () => {
    expect(calc('SWITCH(2,1,"one",2,"two","many")')).toBe('two');
    expect(calc('SWITCH(9,1,"one",2,"two","many")')).toBe('many');
    expect(calc('SWITCH(9,1,"one",2,"two")')).toEqual(err('#N/A'));
    expect(calc('SWITCH("B","a",1,"b",2)')).toBe(2);
    expect(calc('TRUE()')).toBe(true);
    expect(calc('FALSE()')).toBe(false);
  });
});

describe('text', () => {
  it('CONCAT, CONCATENATE, TEXTJOIN', () => {
    expect(calc('CONCAT(A2:A3," & ",B2)', TABLE)).toBe('applebanana & 10');
    expect(calc('CONCATENATE("a",1,TRUE)')).toBe('a1TRUE');
    expect(calc('CONCATENATE(A2:A3)', TABLE)).toEqual(err('#VALUE!'));
    expect(calc('TEXTJOIN(", ",TRUE,A1:A3,"",B9)', TABLE)).toBe('Fruit, apple, banana');
    expect(calc('TEXTJOIN("-",FALSE,"a","","b")')).toBe('a--b');
    expect(calc('CONCAT(1/0)')).toEqual(err('#DIV/0!'));
  });

  it('LEFT, RIGHT, MID, LEN', () => {
    expect(calc('LEFT("Spreadsheet",6)')).toBe('Spread');
    expect(calc('LEFT("abc")')).toBe('a');
    expect(calc('LEFT("abc",9)')).toBe('abc');
    expect(calc('LEFT("abc",-1)')).toEqual(err('#VALUE!'));
    expect(calc('RIGHT("Spreadsheet",5)')).toBe('sheet');
    expect(calc('RIGHT("abc",0)')).toBe('');
    expect(calc('MID("Spreadsheet",7,5)')).toBe('sheet');
    expect(calc('MID("abc",0,1)')).toEqual(err('#VALUE!'));
    expect(calc('LEN("hello")')).toBe(5);
    expect(calc('LEN(12.5)')).toBe(4);
    expect(calc('LEN(A1)')).toBe(0);
  });

  it('UPPER, LOWER, PROPER, TRIM, EXACT, REPT', () => {
    expect(calc('UPPER("abc")')).toBe('ABC');
    expect(calc('LOWER("ABC")')).toBe('abc');
    expect(calc('PROPER("the quick-brown FOX")')).toBe('The Quick-Brown Fox');
    expect(calc('TRIM("  a   b  ")')).toBe('a b');
    expect(calc('EXACT("a","A")')).toBe(false);
    expect(calc('EXACT("a","a")')).toBe(true);
    expect(calc('REPT("ab",3)')).toBe('ababab');
    expect(calc('REPT("ab",-1)')).toEqual(err('#VALUE!'));
  });

  it('FIND, SEARCH, SUBSTITUTE, REPLACE', () => {
    expect(calc('FIND("b","abcb")')).toBe(2);
    expect(calc('FIND("b","abcb",3)')).toBe(4);
    expect(calc('FIND("B","abc")')).toEqual(err('#VALUE!'));
    expect(calc('SEARCH("B","abc")')).toBe(2);
    expect(calc('SEARCH("c*","abcd")')).toBe(3);
    expect(calc('SEARCH("z","abc")')).toEqual(err('#VALUE!'));
    expect(calc('SUBSTITUTE("a-b-c","-","+")')).toBe('a+b+c');
    expect(calc('SUBSTITUTE("a-b-c","-","+",2)')).toBe('a-b+c');
    expect(calc('SUBSTITUTE("a-b-c","-","+",5)')).toBe('a-b-c');
    expect(calc('REPLACE("abcdef",2,3,"XY")')).toBe('aXYef');
    expect(calc('REPLACE("abc",0,1,"x")')).toEqual(err('#VALUE!'));
  });

  it('TEXT with number and date formats', () => {
    expect(calc('TEXT(1234.567,"0")')).toBe('1235');
    expect(calc('TEXT(1234.567,"0.00")')).toBe('1234.57');
    expect(calc('TEXT(1234.567,"#,##0")')).toBe('1,235');
    expect(calc('TEXT(1234.567,"#,##0.00")')).toBe('1,234.57');
    expect(calc('TEXT(0.256,"0%")')).toBe('26%');
    expect(calc('TEXT(0.256,"0.0%")')).toBe('25.6%');
    expect(calc('TEXT(-1234.5,"$#,##0.00")')).toBe('-$1,234.50');
    expect(calc('TEXT(0.5,"#.##")')).toBe('.5');
    const serial = String(dateToSerial(2026, 3, 7));
    expect(calc(`TEXT(${serial},"yyyy-mm-dd")`)).toBe('2026-03-07');
    expect(calc(`TEXT(${serial},"dd/mm/yyyy")`)).toBe('07/03/2026');
    expect(calc(`TEXT(${serial},"mm/dd/yyyy")`)).toBe('03/07/2026');
    expect(calc(`TEXT(${serial},"mmm d, yyyy")`)).toBe('Mar 7, 2026');
    expect(calc(`TEXT(${serial},"d mmm yyyy")`)).toBe('7 Mar 2026');
    expect(calc(`TEXT(${serial},"dddd")`)).toBe('Saturday');
    expect(calc('TEXT("abc","0")')).toBe('abc');
  });

  it('VALUE', () => {
    expect(calc('VALUE("1,234.5")')).toBe(1234.5);
    expect(calc('VALUE("12%")')).toBe(0.12);
    expect(calc('VALUE("$5")')).toBe(5);
    expect(calc('VALUE(7)')).toBe(7);
    expect(calc('VALUE("abc")')).toEqual(err('#VALUE!'));
  });
});

describe('dates', () => {
  const today = dateToSerial(2026, 10, 16);

  it('TODAY and NOW read the clock (UTC)', () => {
    expect(calc('TODAY()')).toBe(today);
    const now = calc('NOW()');
    expect(typeof now === 'number' && Math.abs(now - (today + 15.5 / 24)) < 1e-9).toBe(true);
    expect(getFunction('TODAY')?.volatile).toBe(true);
  });

  it('DATE, YEAR, MONTH, DAY', () => {
    expect(calc('DATE(2026,10,16)')).toBe(today);
    expect(calc('DATE(2026,13,1)')).toBe(dateToSerial(2027, 1, 1));
    expect(calc('DATE(2026,3,0)')).toBe(dateToSerial(2026, 2, 28));
    expect(calc('DATE(26,1,1)')).toBe(dateToSerial(1926, 1, 1));
    expect(calc('DATE(10000,1,1)')).toEqual(err('#NUM!'));
    expect(calc('YEAR(DATE(2026,10,16))')).toBe(2026);
    expect(calc('MONTH(DATE(2026,10,16))')).toBe(10);
    expect(calc('DAY(DATE(2026,10,16))')).toBe(16);
    expect(calc('YEAR(-1)')).toEqual(err('#NUM!'));
    expect(calc('YEAR("x")')).toEqual(err('#VALUE!'));
    expect(calc('YEAR(A1)', { A1: '2026-10-16' })).toBe(2026);
  });

  it('WEEKDAY', () => {
    // 2026-10-16 is a Friday.
    expect(calc('WEEKDAY(DATE(2026,10,16))')).toBe(6);
    expect(calc('WEEKDAY(DATE(2026,10,16),2)')).toBe(5);
    expect(calc('WEEKDAY(DATE(2026,10,16),3)')).toBe(4);
    expect(calc('WEEKDAY(DATE(2026,10,18),2)')).toBe(7);
    expect(calc('WEEKDAY(DATE(2026,10,16),9)')).toEqual(err('#NUM!'));
  });

  it('EDATE, EOMONTH, DAYS', () => {
    expect(calc('EDATE(DATE(2026,1,31),1)')).toBe(dateToSerial(2026, 2, 28));
    expect(calc('EDATE(DATE(2024,1,31),1)')).toBe(dateToSerial(2024, 2, 29));
    expect(calc('EDATE(DATE(2026,3,15),-3)')).toBe(dateToSerial(2025, 12, 15));
    expect(calc('EOMONTH(DATE(2026,2,10),0)')).toBe(dateToSerial(2026, 2, 28));
    expect(calc('EOMONTH(DATE(2026,2,10),-1)')).toBe(dateToSerial(2026, 1, 31));
    expect(calc('EOMONTH(DATE(2026,11,10),2)')).toBe(dateToSerial(2027, 1, 31));
    expect(calc('DAYS(DATE(2026,12,25),DATE(2026,10,16))')).toBe(70);
    expect(calc('DAYS("x",1)')).toEqual(err('#VALUE!'));
  });
});

describe('lookups', () => {
  it('VLOOKUP exact and approximate', () => {
    expect(calc('VLOOKUP("banana",A2:C5,3,FALSE)', TABLE)).toBe(0.25);
    expect(calc('VLOOKUP("BANANA",A2:C5,2,FALSE)', TABLE)).toBe(5);
    expect(calc('VLOOKUP("ch*",A2:C5,2,FALSE)', TABLE)).toBe(20);
    expect(calc('VLOOKUP("kiwi",A2:C5,2,FALSE)', TABLE)).toEqual(err('#N/A'));
    expect(calc('VLOOKUP("apple",A2:C5,4,FALSE)', TABLE)).toEqual(err('#REF!'));
    expect(calc('VLOOKUP("apple",A2:C5,0,FALSE)', TABLE)).toEqual(err('#VALUE!'));
    const grades = { A1: '0', B1: 'F', A2: '60', B2: 'D', A3: '70', B3: 'C', A4: '80', B4: 'B', A5: '90', B5: 'A' };
    expect(calc('VLOOKUP(85,A1:B5,2)', grades)).toBe('B');
    expect(calc('VLOOKUP(90,A1:B5,2,TRUE)', grades)).toBe('A');
    expect(calc('VLOOKUP(-1,A1:B5,2)', grades)).toEqual(err('#N/A'));
    expect(calc('VLOOKUP(1,5,1)')).toEqual(err('#VALUE!'));
  });

  it('HLOOKUP', () => {
    const row = { A1: 'q1', B1: 'q2', C1: 'q3', A2: '10', B2: '20', C2: '30' };
    expect(calc('HLOOKUP("q2",A1:C2,2,FALSE)', row)).toBe(20);
    expect(calc('HLOOKUP("q9",A1:C2,2,FALSE)', row)).toEqual(err('#N/A'));
    expect(calc('HLOOKUP("q2",A1:C2,3,FALSE)', row)).toEqual(err('#REF!'));
  });

  it('XLOOKUP with modes and a fallback', () => {
    expect(calc('XLOOKUP("cherry",A2:A5,B2:B5)', TABLE)).toBe(20);
    expect(calc('XLOOKUP("kiwi",A2:A5,B2:B5,"none")', TABLE)).toBe('none');
    expect(calc('XLOOKUP("kiwi",A2:A5,B2:B5)', TABLE)).toEqual(err('#N/A'));
    expect(calc('XLOOKUP(7,B2:B5,A2:A5,,-1)', TABLE)).toBe('banana');
    expect(calc('XLOOKUP(7,B2:B5,A2:A5,,1)', TABLE)).toBe('apple');
    expect(calc('XLOOKUP(99,B2:B5,A2:A5,,1)', TABLE)).toEqual(err('#N/A'));
    expect(calc('XLOOKUP("b*",A2:A5,B2:B5,,2)', TABLE)).toBe(5);
    expect(calc('XLOOKUP("a*",A2:A5,B2:B5,,2,-1)', TABLE)).toBe(0);
    const row = { A1: 'x', B1: 'y', A2: '1', B2: '2' };
    expect(calc('XLOOKUP("y",A1:B1,A2:B2)', row)).toBe(2);
    expect(calc('XLOOKUP("y",A1:B2,A2:B2)', row)).toEqual(err('#VALUE!'));
  });

  it('INDEX and MATCH', () => {
    expect(calc('INDEX(A1:C5,3,2)', TABLE)).toBe(5);
    expect(calc('INDEX(A2:A5,2)', TABLE)).toBe('banana');
    expect(calc('INDEX(A1:C1,3)', TABLE)).toBe('Price');
    expect(calc('INDEX(A1:C5,9,1)', TABLE)).toEqual(err('#REF!'));
    expect(calc('INDEX(A1:C5,0,1)', TABLE)).toEqual(err('#VALUE!'));
    expect(calc('MATCH("cherry",A2:A5,0)', TABLE)).toBe(3);
    expect(calc('MATCH("kiwi",A2:A5,0)', TABLE)).toEqual(err('#N/A'));
    expect(calc('MATCH(15,A1:A3)', { A1: '10', A2: '20', A3: '30' })).toBe(1);
    expect(calc('MATCH(25,A1:A3,1)', { A1: '10', A2: '20', A3: '30' })).toBe(2);
    expect(calc('MATCH(25,A1:A3,-1)', { A1: '30', A2: '20', A3: '10' })).toBe(1);
    expect(calc('MATCH(5,A1:A3,1)', { A1: '10', A2: '20', A3: '30' })).toEqual(err('#N/A'));
    expect(calc('INDEX(B2:B5,MATCH("cherry",A2:A5,0))', TABLE)).toBe(20);
    expect(calc('MATCH(1,A1:B2,0)', { A1: '1' })).toEqual(err('#N/A'));
  });

  it('ROW, COLUMN, ROWS, COLUMNS', () => {
    expect(calc('ROW()')).toBe(1000);
    expect(calc('COLUMN()')).toBe(26);
    expect(calc('ROW(C7)')).toBe(7);
    expect(calc('COLUMN(C7)')).toBe(3);
    expect(calc('ROW(B2:D9)')).toBe(2);
    expect(calc('ROWS(B2:D9)')).toBe(8);
    expect(calc('COLUMNS(B2:D9)')).toBe(3);
    expect(calc('ROW(5)')).toEqual(err('#VALUE!'));
  });
});

describe('information', () => {
  it('IS functions accept errors', () => {
    expect(calc('ISBLANK(A1)')).toBe(true);
    expect(calc('ISBLANK(A1)', { A1: 'x' })).toBe(false);
    expect(calc('ISNUMBER(A1)', { A1: '3' })).toBe(true);
    expect(calc('ISNUMBER(A1)', { A1: "'3" })).toBe(false);
    expect(calc('ISTEXT("a")')).toBe(true);
    expect(calc('ISTEXT(1)')).toBe(false);
    expect(calc('ISLOGICAL(TRUE)')).toBe(true);
    expect(calc('ISERROR(1/0)')).toBe(true);
    expect(calc('ISERROR(1)')).toBe(false);
    expect(calc('ISERR(NA())')).toBe(false);
    expect(calc('ISERR(1/0)')).toBe(true);
    expect(calc('ISNA(NA())')).toBe(true);
    expect(calc('ISNA(1/0)')).toBe(false);
    expect(calc('NA()')).toEqual(err('#N/A'));
  });
});

describe('operators and coercion', () => {
  it('coerces text in arithmetic and rejects what is not a number', () => {
    expect(calc('"3"+1')).toBe(4);
    expect(calc('"abc"+1')).toEqual(err('#VALUE!'));
    expect(calc('""+1')).toEqual(err('#VALUE!'));
    expect(calc('A1+1')).toBe(1);
    expect(calc('TRUE+1')).toBe(2);
    expect(calc('A1&"x"')).toBe('x');
    expect(calc('1/3&""')).toBe('0.333333333333333');
    expect(calc('2^-1')).toBe(0.5);
    expect(calc('0^0')).toEqual(err('#NUM!'));
    expect(calc('1/0')).toEqual(err('#DIV/0!'));
    expect(calc('50%')).toBe(0.5);
    expect(calc('-A1', { A1: '4' })).toBe(-4);
  });

  it('compares numbers < text < booleans, text without case', () => {
    expect(calc('1<"a"')).toBe(true);
    expect(calc('"a"<TRUE')).toBe(true);
    expect(calc('"abc"="ABC"')).toBe(true);
    expect(calc('"b">"a"')).toBe(true);
    expect(calc('A1=0')).toBe(true);
    expect(calc('A1=""')).toBe(true);
    expect(calc('A1=FALSE')).toBe(true);
    expect(calc('2>=2')).toBe(true);
    expect(calc('2<>2')).toBe(false);
  });

  it('propagates the left error first', () => {
    expect(calc('(1/0)+NA()')).toEqual(err('#DIV/0!'));
    expect(calc('NA()+(1/0)')).toEqual(err('#N/A'));
    expect(calc('#REF!+1')).toEqual(err('#REF!'));
  });

  it('shows an empty reference as 0, and a multi-cell range as #VALUE!', () => {
    expect(calc('A1')).toBe(0);
    expect(calc('A1:B2')).toEqual(err('#VALUE!'));
    expect(calc('A1:A1', { A1: '5' })).toBe(5);
  });

  it('reads other sheets and #REF! for unknown ones', () => {
    expect(calc('Sheet2!A1*2', { 'Sheet2!A1': '21' })).toBe(42);
    expect(calc('SUM(Sheet2!A1:A3)', { 'Sheet2!A1': '1', 'Sheet2!A3': '2' })).toBe(3);
    expect(calc("'sheet2'!A1", { 'Sheet2!A1': 'x' })).toBe('x');
    expect(calc('Nope!A1')).toEqual(err('#REF!'));
    expect(calc('SUM(Nope!A1:A2)')).toEqual(err('#REF!'));
  });

  it('is never NaN', () => {
    for (const formula of ['SQRT(-4)', 'POWER(-1,0.5)', 'LN(-1)']) {
      const value = calc(formula);
      expect(isSheetError(value)).toBe(true);
    }
  });
});
