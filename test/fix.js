// node test/fix.js <luau binary> [script.lua] : runs the "Copy Picture Script" script on a pretend game. Every call that waits in
// Studio (GetProductInfo, GetObjects, LoadAsset, task.wait) yields here too, so waiting where Luau doesn't allow it fails the test.
const L = require('../js/luau.js'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const script = process.argv[3] ? fs.readFileSync(process.argv[3], 'utf8') : L.FIX_PICTURES;
const code = `
local asked = {}
local function thing(class, attributes, children, more)
	local t = more or {}
	t.ClassName, t.Name = class, t.Name or class
	t.children = children or {}
	for _, c in t.children do c.Parent = t end
	function t:IsA(name) return name == class end
	function t:GetAttribute(name) return attributes and attributes[name] end
	function t:SetAttribute(name, value) attributes[name] = value end
	function t:GetDescendants()
		local all = {}
		for _, c in t.children do table.insert(all, c) for _, d in c:GetDescendants() do table.insert(all, d) end end
		return all
	end
	return t
end
-- 1000001.. are Decal IDs, their picture is the number + 5000000. 2000001 is already an image. 3000003 needs LoadAsset. 4000004 doesn't exist.
local function decal(id) return thing("Decal", nil, nil, { Texture = "http://www.roblox.com/asset/?id=" .. string.format("%d", id + 5000000) }) end
local roll = thing("Model", { DecalIds = "1000001, 1000002,1000001, 2000001" })
local song1, song2 = thing("Folder", { DecalIds = "3000003" }), thing("Folder", { DecalIds = "" })
local long = thing("Folder", { DecalIds = "4000004, 1000003" })
local module = thing("ModuleScript", nil, nil, { Source = 'return {\\n\\tTitle = "1000001",\\n\\tImages = { 1000001, 1000004 },\\n\\tData = "1234567,+1|"\\n}' })
local workspace = thing("Workspace", nil, { roll, thing("Model", nil, { thing("Folder", nil, { song1, song2, long }) }) })
local storage = thing("ServerStorage", nil, { thing("Folder", nil, { module }, { Name = "Songs" }) })
local services = { ServerStorage = storage, ReplicatedStorage = thing("ReplicatedStorage"),
	MarketplaceService = { GetProductInfo = function(_, id) coroutine.yield() asked[id] = (asked[id] or 0) + 1 return { AssetTypeId = if id == 2000001 then 1 else 13 } end },
	InsertService = { LoadAsset = function(_, id) coroutine.yield() if id ~= 3000003 then error("not allowed") end return thing("Model", nil, { decal(id) }) end } }
local game = { GetService = function(_, name) return services[name] end, GetObjects = function(_, url)
	coroutine.yield()
	local id = tonumber(string.match(url, "%d+$"))
	if id > 3000000 then error("no such asset") end
	return { decal(id) }
end }
local task, Enum = { wait = function() coroutine.yield() end }, { InfoType = { Asset = 0 } }
local lines = {}
local function print(...) table.insert(lines, table.concat({ ... }, " ")) end
local warn = print
local run = coroutine.create(function()
${script}
end)
local waits = 0
while coroutine.status(run) ~= "dead" do
	local ok, why = coroutine.resume(run)
	if not ok then error("the script stopped: " .. tostring(why)) end
	waits += 1
end
local function same(name, got, want) if got ~= want then error(name .. ": " .. tostring(got) .. " instead of " .. want) end end
same("roll", roll:GetAttribute("DecalIds"), "6000001, 6000002,6000001, 2000001")
same("song 1", song1:GetAttribute("DecalIds"), "8000003")
same("song without pictures", song2:GetAttribute("DecalIds"), "")
same("missing picture", long:GetAttribute("DecalIds"), "4000004, 6000003")
same("song module", module.Source, 'return {\\n\\tTitle = "1000001",\\n\\tImages = { 6000001, 6000004 },\\n\\tData = "1234567,+1|"\\n}')
for id, times in asked do same("lookups of " .. id, times, 1) end
getfenv().print(waits .. " waits, all right. The script says: " .. table.concat(lines, " / "))
`;
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fix-')), 'fix.luau');
fs.writeFileSync(file, code);
try { process.stdout.write(execFileSync(process.argv[2], [file], { encoding: 'utf8', stdio: 'pipe' })); }
catch (err) { console.log(String(err.stdout) + String(err.stderr)); process.exitCode = 1; }
