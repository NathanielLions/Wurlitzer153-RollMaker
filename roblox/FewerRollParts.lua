-- VERSION 2. Wurlitzer 153: fewer parts in the paper rolls, so that many of them don't slow a game down.
-- HOW TO USE: stop the game, open View > Command Bar in Studio, paste all of this, press Enter. Save the place afterwards.
-- It goes through every roll and roll box in the place. You can run it again whenever you like. Ctrl+Z undoes it.
--
-- A roll in a closed box: about 220 parts become 3 (the box, its label, the roll inside).
-- A loose roll or an open box: the many strips of the roll become a few cylinders. What lies open stays as it was.
-- The logos on the labels: hundreds of tiny frames become one picture each, if Roblox lets this place show those pictures.
-- Songs, picture IDs, tags, names, colors and places are not touched.
local LOGO_PICTURES = true -- false: leave the logos as they are

-- The uploaded white logos. Where the drawing is in the picture: left, top, right, bottom, as parts of the whole.
local LOGOS = {
	Wurlitzer = { 85072842898358, 60 / 648, 11 / 108, 605 / 648, 93 / 108 },
	Padderalt = { 85688991801705, 24 / 2048, 24 / 946, 2024 / 2048, 922 / 946 },
	ShowtimeAlternate = { 101896385760529, 24 / 2048, 27 / 756, 2024 / 2048, 729 / 756 },
	JHendriks = { 123229672062406, 24 / 2048, 24 / 1551, 2024 / 2048, 1527 / 1551 },
}
local Tags = game:GetService("CollectionService")
local History = game:GetService("ChangeHistoryService")
if game:GetService("RunService"):IsRunning() then error("Wurlitzer 153: stop the game first, then run this again.", 0) end

local function count(top)
	local n = 0
	for _, d in top:GetDescendants() do
		if d:IsA("BasePart") then n += 1 end
	end
	return n
end
local function named(top, name)
	local list = {}
	for _, d in top:GetChildren() do
		if d:IsA("BasePart") and d.Name == name then table.insert(list, d) end
	end
	return list
end
-- The room that these parts fill, seen along the sides of "frame": its middle and its size
local function room(parts, frame)
	local low, high = Vector3.one * math.huge, Vector3.one * -math.huge
	for _, p in parts do
		local at, half = frame:ToObjectSpace(p.CFrame), p.Size / 2
		local r, u, b = at.RightVector * half.X, at.UpVector * half.Y, at.LookVector * half.Z
		local reach = Vector3.new(math.abs(r.X) + math.abs(u.X) + math.abs(b.X), math.abs(r.Y) + math.abs(u.Y) + math.abs(b.Y), math.abs(r.Z) + math.abs(u.Z) + math.abs(b.Z))
		low, high = low:Min(at.Position - reach), high:Max(at.Position + reach)
	end
	return (low + high) / 2, high - low
end
local function quiet(part)
	part.CanCollide, part.CanTouch, part.CanQuery, part.CastShadow = false, false, false, false
end
-- Parts that are not anchored must stay together
local function join(part, to)
	if part.Anchored then return end
	local weld = Instance.new("WeldConstraint")
	weld.Part0, weld.Part1 = to, part
	weld.Parent = part
end
-- The model keeps its place and its middle when its main part changes
local function setMain(model, part)
	local pivot = model:GetPivot()
	model.PrimaryPart = part
	part.PivotOffset = part.CFrame:ToObjectSpace(pivot)
end

local STRIPS = { "PaperOutside", "PaperEdge", "Tube", "TubeInside", "LeaderBack" }
-- hidden: the roll lies in a closed box, so nobody sees it
local function simpleRoll(roll, hidden)
	local paper = named(roll, "Paper")[1]
	if not paper or #named(roll, "PaperOutside") < 2 then return false end -- done already, or not a roll we know
	local wrapped = #named(roll, "Leader") == 0
	local color = {}
	for _, name in STRIPS do
		for _, p in named(roll, name) do
			color[name] = color[name] or p.Color
			p:Destroy()
		end
	end
	paper.Transparency = 0
	if hidden then
		quiet(paper)
		return true
	end
	local k = paper.Size.X / (7 / 12) -- 1, unless somebody made the roll bigger
	local across = paper.Size.Y
	local function round(name, longer, size, tint, off)
		local p = Instance.new("Part")
		p.Name, p.Shape, p.Material = name, Enum.PartType.Cylinder, paper.Material
		p.TopSurface, p.BottomSurface = Enum.SurfaceType.Smooth, Enum.SurfaceType.Smooth
		p.Anchored, p.Color = paper.Anchored, tint
		p.Size = Vector3.new(paper.Size.X + longer * k, size, size)
		p.CFrame = paper.CFrame * CFrame.new(0, -off * k, -off * k)
		quiet(p)
		join(p, paper)
		p.Parent = roll
	end
	round("PaperEdge", 0.006, across - 0.0015 * k, color.PaperEdge or Color3.fromRGB(112, 116, 114), 0)
	round("Tube", 0.012, 2.25 / 12 * k, color.Tube or Color3.fromRGB(146, 146, 138), 0)
	round("TubeInside", 0.018, 2 / 12 * k, Color3.fromRGB(44, 44, 41), 0)
	local red = color.LeaderBack or Color3.fromRGB(124, 28, 40)
	if wrapped then
		round("LeaderBack", -0.26, across + 0.006 * k, red, 0) -- the leader is wound round the roll: a red band
	else
		round("LeaderBack", -0.002, across, red, 0.0035) -- it comes round the back
	end
	return true
end

local function simpleBox(box)
	local bottom, lid = box:FindFirstChild("Bottom"), box:FindFirstChild("Lid")
	if not bottom or not lid then return nil end
	local floor, plates = named(bottom, "Cardboard"), named(lid, "Cardboard")
	if #floor == 0 or #plates == 0 then return nil end
	local frame = floor[1].CFrame
	local a, sizeA = room(floor, frame)
	local b = room(plates, frame)
	if (a - b).Magnitude > 0.1 * sizeA.X then return false end -- the lid is off
	for _, p in plates do table.insert(floor, p) end
	local middle, size = room(floor, frame)
	local block = plates[1]:Clone()
	block:ClearAllChildren()
	block.Name, block.Size, block.CFrame, block.PivotOffset = "Box", size, frame * CFrame.new(middle), CFrame.identity
	block.CanCollide, block.CanTouch, block.CanQuery, block.CastShadow = true, true, true, true
	block.Parent = box
	for _, label in named(lid, "Label") do
		quiet(label)
		for _, weld in label:GetChildren() do
			if weld:IsA("WeldConstraint") then weld:Destroy() end
		end
		join(label, block)
		label.Parent = box
	end
	for _, d in box:GetChildren() do
		local paper = d:IsA("Model") and d:FindFirstChild("Paper")
		if paper then join(paper, block) end
	end
	setMain(box, block)
	-- anything of your own that was put in the box stays
	for _, part in { bottom, lid } do
		for _, p in named(part, "Cardboard") do p:Destroy() end
		if #part:GetChildren() == 0 then part:Destroy() end
	end
	box:SetAttribute("LidBack", nil)
	return true
end

------------------------------------------------------------------ the logos
local pictures = {} -- pictures[name] = the address, or false when it can't be shown here
local function inside(id) -- an upload often has a Decal ID, and the picture itself has another one
	local ok, info = pcall(function() return game:GetService("MarketplaceService"):GetProductInfo(id, Enum.InfoType.Asset) end)
	if ok and info and info.AssetTypeId == 1 then return id end
	for _, get in { function() return game:GetObjects("rbxassetid://" .. string.format("%d", id)) end, function() return { game:GetService("InsertService"):LoadAsset(id) } end } do
		local worked, list = pcall(get)
		for _, top in if worked and type(list) == "table" then list else {} do
			local all = top:GetDescendants()
			table.insert(all, top)
			for _, d in all do
				local n = d:IsA("Decal") and tonumber(string.match(d.Texture, "(%d+)%D*$"))
				if n and n ~= id then return n end
			end
		end
	end
	return nil
end
local function pictureOf(name)
	if pictures[name] == nil then
		pictures[name] = false
		local id = inside(LOGOS[name][1])
		if id then
			local address = "rbxassetid://" .. string.format("%d", id)
			local try = Instance.new("ImageLabel")
			try.Image = address
			local good = false
			pcall(function()
				game:GetService("ContentProvider"):PreloadAsync({ try }, function(_, status)
					if status == Enum.AssetFetchStatus.Success then good = true end
				end)
			end)
			try:Destroy()
			if good then pictures[name] = address end
		end
	end
	return pictures[name]
end
local OLDER = { Wurlitzer = "96044033776576", Padderalt = "77595538232145", ShowtimeAlternate = "84938125190882" }
local renewed = 0
local function simpleLogos(top)
	local found = {}
	for _, d in top:GetDescendants() do
		local older = d.Name == "JHendriks" and d:IsA("Frame") and d.Size.X.Offset < d.Size.Y.Offset -- the logo of before: new_hendriks_logo.lua changes it
		if LOGOS[d.Name] and not older and d:IsA("Frame") and #d:GetChildren() > 20 then table.insert(found, d) end
	end
	local gone = 0
	-- done before, with a logo picture that may not show in other people's games: the new picture
	for _, d in top:GetDescendants() do
		local name = d:IsA("ImageLabel") and (if d.Name == "Picture" and d.Parent then d.Parent.Name else d.Name)
		if name and OLDER[name] and string.find(d.Image, OLDER[name], 1, true) then
			local address = pictureOf(name)
			if address then
				d.Image = address
				renewed += 1
			end
		end
	end
	for _, frame in found do
		local address = pictureOf(frame.Name)
		if address then
			local ink = {}
			for _, i in frame:GetChildren() do
				if i.Name == "Ink" then table.insert(ink, i) end
			end
			local _, x0, y0, x1, y1 = table.unpack(LOGOS[frame.Name])
			local image = Instance.new("ImageLabel")
			image.Name = "Picture"
			image.BackgroundTransparency, image.BorderSizePixel = 1, 0
			image.ScaleType = Enum.ScaleType.Stretch
			image.Size = UDim2.fromScale(1 / (x1 - x0), 1 / (y1 - y0))
			image.Position = UDim2.fromScale(-x0 / (x1 - x0), -y0 / (y1 - y0))
			image.ImageColor3 = ink[1].BackgroundColor3 -- the pictures are white, so they take this color
			image.Image = address
			image.Parent = frame
			for _, i in ink do i:Destroy() end
			gone += #ink
		end
	end
	return gone
end

------------------------------------------------------------------ all of them
local recording = History:TryBeginRecording("Fewer roll parts", "Fewer parts in the paper rolls")
local before, after, boxes, open, loose, frames, wrong = 0, 0, 0, 0, 0, 0, 0
local done = {}
local function work(top, act)
	local n = count(top)
	local ok, why = pcall(act)
	if ok and LOGO_PICTURES then
		local fine, gone = pcall(simpleLogos, top)
		if fine then frames += gone end
	end
	if not ok then
		wrong += 1
		warn("Wurlitzer 153: " .. top:GetFullName() .. " could not be changed: " .. tostring(why))
	end
	before += n
	after += count(top)
end
for _, box in Tags:GetTagged("Wurlitzer153RollBox") do
	work(box, function()
		local closed = simpleBox(box)
		if closed == nil then closed = named(box, "Box")[1] ~= nil end
		for _, roll in box:GetDescendants() do
			if roll:IsA("Model") and Tags:HasTag(roll, "Wurlitzer153Roll") then
				done[roll] = true
				simpleRoll(roll, closed)
			end
		end
		if closed then boxes += 1 else open += 1 end
	end)
end
for _, roll in Tags:GetTagged("Wurlitzer153Roll") do
	if not done[roll] then
		work(roll, function() simpleRoll(roll, false) end)
		loose += 1
	end
end
if recording then History:FinishRecording(recording, Enum.FinishRecordingOperation.Commit) end
print(string.format("Wurlitzer 153: %d closed boxes, %d open boxes and %d loose rolls. Parts before: %d, now: %d. Logo frames replaced by pictures: %d. Logo pictures renewed: %d.", boxes, open, loose, before, after, frames, renewed))
if LOGO_PICTURES then
	for name, address in pictures do
		if not address then warn("Wurlitzer 153: the picture of the logo " .. name .. " can't be shown in this place, so that logo stays as it was.") end
	end
end
if wrong == 0 then print("Wurlitzer 153: done (fewer_roll_parts version 2). Save the place.") end
