-- RollReader: finds the paper rolls in the game and reads the song from one.
-- A roll is any Model with the tag "Wurlitzer153Roll". It can be anywhere, and it is only data:
-- nothing in it is run, and a script somebody hides in it is ignored here.
--
-- Attributes: RollFormat (1), Title, Composer, ArrangedBy, Label (lines), Length and Leader (seconds),
-- PaperColor (tan, green or white), Stamps (the logos printed on picture 1),
-- PaperSpeed (studs a second), PictureStuds (paper on one picture), DecalIds ("1, 2, 3", in order).
-- Inside: a StringValue "Notes" with the song string.
local RollReader = {}

RollReader.Tag = "Wurlitzer153Roll"
RollReader.MostLetters = 190000
RollReader.MostSeconds = 600
RollReader.MostPictures = 60

local TUBE = 2.25 / 12 -- the cardboard tube, across, in studs
local THICK = 0.0025 / 12 -- the paper, measured from a video: give or take 0.0005

local function text(model, name, most)
	local value = model:GetAttribute(name)
	return if type(value) == "string" then string.sub(value, 1, most) else ""
end

local function number(model, name, least, most)
	local value = model:GetAttribute(name)
	if type(value) ~= "number" or value ~= value or value < least or value > most then return nil end
	return value
end

local function ids(list, most)
	local found = {}
	for id in string.gmatch(list, "%d+") do
		if #id < 6 or #id > 16 or #found >= most then return {} end
		table.insert(found, tonumber(id))
	end
	return found
end

-- Returns the song in the same shape as a Song script, or nil and the reason. Check Data with SongCheck after this.
function RollReader.Read(model)
	if model:GetAttribute("RollFormat") ~= 1 then return nil, "This roll was made for another version of the organ." end
	local notes = model:FindFirstChild("Notes")
	if not notes or not notes:IsA("StringValue") or notes.Value == "" then return nil, "This roll has no notes." end
	if #notes.Value > RollReader.MostLetters then return nil, "This roll is too long." end
	local length = number(model, "Length", 0.1, RollReader.MostSeconds)
	local speed = number(model, "PaperSpeed", 0.001, 10)
	if not length or not speed then return nil, "The roll's length or paper speed is wrong." end

	local label = {}
	for line in string.gmatch(text(model, "Label", 1000), "[^\n]+") do
		if #label < 12 then table.insert(label, line) end
	end
	local title = text(model, "Title", 100)
	return {
		Title = if title ~= "" then title else "Untitled roll",
		Composer = text(model, "Composer", 100),
		ArrangedBy = text(model, "ArrangedBy", 100),
		Length = length,
		Leader = number(model, "Leader", 0, length) or 0,
		Label = label,
		PaperColor = if text(model, "PaperColor", 10) == "green" then "green" elseif text(model, "PaperColor", 10) == "white" then "white" else "tan",
		Data = notes.Value,
		Roll = {
			Images = ids(text(model, "DecalIds", 2000), RollReader.MostPictures), -- decal or image ids
			WidthStuds = 7 / 12,
			TileStuds = number(model, "PictureStuds", 0.01, 100),
			StudsPerSecond = speed,
		},
	}
end

-- How far across the paper is on a tube or spool, in studs. seconds = how much of the song is wound on it.
function RollReader.Across(song, seconds, core)
	core = core or TUBE
	return math.sqrt(core * core + 4 * math.max(0, seconds) * song.Roll.StudsPerSecond * THICK / math.pi)
end

-- Calls added(model) for every roll in the game now and later, and removed(model) when one is deleted.
function RollReader.Watch(added, removed)
	local tags = game:GetService("CollectionService")
	local function check(model)
		if model:IsA("Model") and model:IsDescendantOf(workspace) then task.spawn(added, model) end
	end
	tags:GetInstanceAddedSignal(RollReader.Tag):Connect(check)
	tags:GetInstanceRemovedSignal(RollReader.Tag):Connect(removed)
	for _, model in tags:GetTagged(RollReader.Tag) do check(model) end
end

return RollReader
