// Характеристики з підрозділами: розбір із картки й таблиці, вивід для майданчика
import test from "node:test";
import assert from "node:assert/strict";
import { feedParams, paramLines, parseParamLines, parseParams, paramsOf } from "../src/lib/params.js";

test("заголовки вікна товару стають третім елементом рядка", () => {
  const { list } = parseParams([["Потужність", "5 кВт"], { section: "Розміри в упаковці" }, ["Довжина", "530"], ["Ширина", "340"]]);
  assert.deepEqual(list, [["Потужність", "5 кВт"], ["Довжина", "530", "Розміри в упаковці"], ["Ширина", "340", "Розміри в упаковці"]]);
});

test("старий формат без підрозділів не змінюється", () => {
  assert.deepEqual(parseParams('[["Об\'єм","1 л"]]').list, [["Об'єм", "1 л"]]);
});

test("збережений список розбирається так само", () => {
  const saved = [["А", "1"], ["Довжина", "530", "Упаковка"]];
  assert.deepEqual(parseParams(saved).list, saved);
});

test("назва може повторитись лише в іншому підрозділі", () => {
  assert.equal(parseParams([["Довжина", "1"], { section: "Упаковка" }, ["Довжина", "2"]]).error, undefined);
  const dup = parseParams([{ section: "Упаковка" }, ["Довжина", "1"], ["довжина", "2"]]);
  assert.equal(dup.error, "dup");
});

test("порожній заголовок: без рядків зникає, з рядками — помилка", () => {
  assert.deepEqual(parseParams([["А", "1"], { section: "" }, ["", ""]]).list, [["А", "1"]]);
  assert.equal(parseParams([{ section: " " }, ["А", "1"]]).error, "section");
});

test("рядки без підрозділу йдуть першими, однакові підрозділи зливаються", () => {
  const { list } = parseParams([["А", "1", "X"], ["Б", "2"], ["В", "3", "x"]]);
  assert.deepEqual(list, [["Б", "2"], ["А", "1", "X"], ["В", "3", "X"]]);
});

test("таблиця Excel зберігає підрозділи туди й назад", () => {
  const list = [["Потужність", "5 кВт"], ["Довжина", "530", "Упаковка"], ["Об'єм", "0.093", "Упаковка"]];
  const lines = paramLines({ params: JSON.stringify(list) });
  assert.deepEqual(lines, ["Потужність: 5 кВт", "[Упаковка]", "Довжина: 530", "Об'єм: 0.093"]);
  assert.deepEqual(parseParams(parseParamLines(lines.join("\n"))).list, list);
});

test("для майданчика повтор назви уточнюється підрозділом", () => {
  const p = { params: JSON.stringify([["Довжина", "1"], ["Довжина", "2", "Упаковка"], ["Вага", "3", "Упаковка"]]) };
  assert.deepEqual(feedParams(p), [["Довжина", "1"], ["Довжина (Упаковка)", "2"], ["Вага", "3"]]);
  assert.equal(paramsOf(p).length, 3);
});
