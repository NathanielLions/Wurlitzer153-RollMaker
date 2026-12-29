-- Wurlitzer 153: works out the Image ID behind every Decal ID of the roll pictures and saves it. Run once in the Command Bar, not while playing.
local seen, done, bad, first = {}, 0, {}, nil
local function number(v)
	local ok, s = pcall(function() return if type(v) == "string" then v else v.Uri end)
	return ok and s and tonumber(string.match(s, "(%d+)%D*$")) or nil
end
local function look(list, id)
	for _, top in list do
		local all = top:GetDescendants()
		table.insert(all, 1, top)
		for _, d in all do
			if d:IsA("Decal") then
				for _, name in { "Texture", "ColorMap", "TextureContent", "ColorMapContent" } do
					local ok, v = pcall(function() return d[name] end)
					local n = ok and v and number(v)
					if n and n ~= id then return n end
				end
			end
		end
	end
	return nil
end
local function image(id)
	if seen[id] then return seen[id] end
	local why = "it has no picture in it"
	local ok, info = pcall(function() return game:GetService("MarketplaceService"):GetProductInfo(id, Enum.InfoType.Asset) end)
	if ok and info and info.AssetTypeId == 1 then seen[id] = id return id end
	for try = 1, 3 do
		for _, get in { function() return game:GetObjects("rbxassetid://" .. string.format("%d", id)) end, function() return { game:GetService("InsertService"):LoadAsset(id) } end } do
			local worked, list = pcall(get)
			local n = worked and look(list, id)
			if n then
				seen[id], done = n, done + 1
				first = first or string.format("%d is now %d", id, n)
				return n
			end
			if not worked then why = tostring(list) end
		end
		task.wait(1)
	end
	table.insert(bad, string.format("%d: %s", id, why))
	seen[id] = id
	return id
end
local function ids(text)
	local new = {}
	for id in string.gmatch(text, "%d%d%d%d%d%d+") do
		if not new[id] then new[id] = string.format("%d", image(tonumber(id))) end
	end
	return (string.gsub(text, "%d%d%d%d%d%d+", new))
end
local places = { workspace, game:GetService("ServerStorage"), game:GetService("ReplicatedStorage") }
for _, place in places do
	for _, d in place:GetDescendants() do
		local list = d:GetAttribute("DecalIds")
		if type(list) == "string" then d:SetAttribute("DecalIds", ids(list)) end
		if d:IsA("ModuleScript") and d.Parent and d.Parent.Name == "Songs" then
			local a, b, inside = string.find(d.Source, "Images = (%b{})")
			if a then d.Source = string.sub(d.Source, 1, a - 1) .. "Images = " .. ids(inside) .. string.sub(d.Source, b + 1) end
		end
	end
end
print("Wurlitzer 153: " .. done .. " roll pictures fixed" .. (if first then ", for example " .. first else "") .. ". Not found: " .. #bad)
for _, line in bad do warn("Wurlitzer 153: " .. line) end
