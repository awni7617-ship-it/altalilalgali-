-- metatables, coroutines, closures, misc syntax
local V = {} V.__index = V
function V.new(x, y) return setmetatable({x = x, y = y}, V) end
function V.__add(a, b) return V.new(a.x + b.x, a.y + b.y) end
function V.__eq(a, b) return a.x == b.x and a.y == b.y end
function V.__lt(a, b) return a.x < b.x end
function V.__le(a, b) return a.x <= b.x end
function V.__tostring(a) return "(" .. a.x .. "," .. a.y .. ")" end
function V.__call(self, k) return self.x * k end
function V.__len() return 42 end
function V.__unm(a) return V.new(-a.x, -a.y) end
function V.__concat(a, b) return tostring(a) .. "~" .. tostring(b) end
function V:len2() return self.x ^ 2 + self.y ^ 2 end
local p, q = V.new(1, 2), V.new(3, 4)
print(tostring(p + q), p == V.new(1, 2), p ~= q, p < q, p <= q, p > q, p(10), #p, tostring(-p), p .. q, p .. "s", 5 .. p, p:len2())
local prox = setmetatable({}, {__index = function(t, k) return k .. "!" end, __newindex = function(t, k, v) rawset(t, k, v * 2) end})
prox.a = 5 print(prox.a, prox.b, rawget(prox, "b"))
local Base = {} Base.__index = Base function Base:hi() return "base " .. self.n end
local Derived = setmetatable({}, {__index = Base}) Derived.__index = Derived
print(setmetatable({n = "d"}, Derived):hi())
local co = coroutine.create(function(a, b)
  print("co", a, b)
  local c = coroutine.yield(a + b)
  print("co2", c)
  local d, e = coroutine.yield(c * 2)
  print("co3", d, e)
  return "done", 99
end)
print(coroutine.resume(co, 1, 2)) print(coroutine.status(co)) print(coroutine.resume(co, 10)) print(coroutine.resume(co, "x", "y")) print(coroutine.status(co), coroutine.resume(co))
local gen = coroutine.wrap(function() for i = 1, 3 do coroutine.yield(i) end end)
print(gen(), gen(), gen())
local function iter(n) local i = 0 return function() i += 1 if i <= n then return i, i * i end end end
for i, sq in iter(4) do io2 = (io2 or 0) + sq end print(io2)
print(pcall(coroutine.wrap(function() error("in co") end)))
print(coroutine.resume(coroutine.create(function() local x = nil; x() end)))
-- pcall across yield
local co2 = coroutine.wrap(function() local ok, v = pcall(function() local got = coroutine.yield("y1") error("after " .. got, 0) end) coroutine.yield(ok, v) return "end" end)
print(co2()) print(co2("resume")) print(co2())
-- continue, repeat, nested breaks
for i = 1, 5 do if i % 2 == 0 then continue end if i == 5 then break end print("odd", i) end
local n = 0 repeat local done = n >= 3 n += 1 until done print(n)
local w = 0 while true do w += 1 if w > 5 then break end if w == 2 then continue end end print(w)
-- if expressions, interpolation, varargs
local grade = 85 local g = if grade > 90 then "A" elseif grade > 80 then "B" else "C" print(g)
local name = "Zed" print(`Hi {name}, {1 + 1} {`nested {name:upper()}`} \{x}`)
local function va(...) local a, b = ... local t = {...} return select("#", ...), a, b, #t, ... end
print(va()) print(va(1, nil, 3)) print((va(1, 2)))
local function tail(...) return va(...) end print(tail("z"))
-- types
type Point = { x: number, y: number?, [string]: any }
export type Fn<T...> = (T...) -> (number, ...string)
local function typed<T>(a: T, b: number?, ...: string): (T, number) return a, (b or 0) :: number end
print(typed("q", 5)) local u: { [string]: { number } } = {} local z: typeof(u) = u print(type(z))
-- table lib
local l = {5, 2, 8, 1} table.sort(l) print(table.concat(l, " ")) table.sort(l, function(a, b) return a > b end) print(table.concat(l, " "))
table.insert(l, 1, 99) table.insert(l, 7) print(table.concat(l, " "), table.remove(l), table.remove(l, 1), table.concat(l, " "), table.remove({}))
print(table.find(l, 8), table.find(l, 1000), table.unpack({1, 2, 3}, 2), table.pack(1, nil, 3).n, #table.create(3, 0))
print(table.concat(table.move({1, 2, 3}, 1, 3, 2), ","), next({}), next({7}), rawequal(l, l), rawlen({1, 2}))
local fr = table.freeze({1}) print(pcall(function() fr[1] = 2 end), table.isfrozen(fr), #table.clone(fr))
-- table with holes and mixed deletes during iteration
local m = {} for i = 1, 10 do m["k" .. i] = i end for k, v in pairs(m) do if v % 2 == 0 then m[k] = nil end end local cnt = 0 for _ in m do cnt += 1 end print(cnt)
local arr = {} for i = 1, 5 do arr[i] = i end arr[3] = nil print(arr[3], arr[5]) arr[5] = nil arr[4] = nil print(#arr)
local sp = {} sp[3] = "c" sp[2] = "b" sp[1] = "a" print(#sp, table.concat(sp))
-- bit32, utf8, os
print(bit32.band(12, 10), bit32.bor(12, 10), bit32.bxor(12, 10), bit32.bnot(0), bit32.lshift(1, 31), bit32.rshift(256, 4), bit32.extract(0xF0, 4, 4), bit32.replace(0, 15, 4, 4), bit32.countlz(1), bit32.countrz(8), bit32.arshift(-8, 1), bit32.lrotate(0x80000001, 1))
print(utf8.char(72, 228, 8364, 128512), utf8.len("häß€😀"), utf8.codepoint("€", 1), utf8.offset("aä€b", 3), #utf8.char(128512))
for p, c in utf8.codes("aä€") do print(p, c) end
print(("🪙 5"):sub(1, 4), ("🪙 5"):len(), ("ä"):byte(1, -1), ("x🪙"):reverse():len())
print(os.time({year = 2024, month = 1, day = 1, hour = 0}), os.date("!%Y-%m-%d %H:%M:%S", 86400), os.date("!*t", 0).year)
local d = {} d.a, d.b = 1 print(d.a, d.b) local i1, arr2 = 1, {} i1, arr2[i1] = i1 + 1, 20 print(i1, arr2[1], arr2[2])
local swap1, swap2 = 1, 2 swap1, swap2 = swap2, swap1 print(swap1, swap2)
print(#{n = 1}, #{1, 2, nil, 4}, {} == {}, "a" .. 1 .. 2)
local obj = setmetatable({}, {__iter = function() return next, {10, 20} end}) for k, v in obj do print(k, v) end
print(type(print), type(nil), type({}), type("x"), type(2), type(print) == "function", typeof(5))
print(string.rep("ab", 3), ("test"):len(), ("%d"):format(5), ("a b c"):gsub(" ", "_"))
print(tostring(1e15), 1e14, 123456.789e3, 0x7fffffffffffffff, 5 // 0.3, 3 % math.huge, -3 % math.huge)
goto_ = 1 print(goto_) local function noret() end print(noret(), (noret()))
print(math.log(8, 2), math.log(100, 10), math.exp(0), math.sqrt(2), math.atan2(1, 1), math.deg(math.pi), math.rad(180))
print(1_000_000, 0b101, 0xFF, .5, 5e-1, 3., "\65\x41\u{41}\z   
   z", 'q"q', [[long
string]], [==[a]]b]==])
