-- RollReader: finds the paper rolls in the game and reads the song from one.
-- A roll is any Model with the tag "Wurlitzer153Roll". It can be anywhere, and it is only data:
-- nothing in it is run, and a script somebody hides in it is ignored here.
--
-- Attributes: RollFormat (1), Title, Composer, ArrangedBy, Label (lines), Length and Leader (seconds),
-- PaperColor (tan, green or white), Stamps (the logos printed on picture 1),
-- PaperSpeed (studs a second), PictureStuds (paper on one picture), DecalIds ("1, 2, 3", in order).
-- Inside: a StringValue "Notes" with the song string.
--
-- A roll with more songs has RollFormat 2 and a Folder "Songs" with Folders "Song01", "Song02"... in playing order. Each has
-- its own attributes and Notes, like a roll with one song. On the paper, a song starts where the one before it ends (Length),
-- so the last picture of a song is cut off there. After the last song comes the rewind hole, which is not in the pictures.
--
-- A cardboard box is a Model with the tag "Wurlitzer153RollBox": models "Bottom" and "Lid", and the roll in it. The lid stands
-- behind the box; LidBack is how many studs it must move forward to close it.
local RollReader = {}

RollReader.Tag = "Wurlitzer153Roll"
RollReader.MostLetters = 190000
RollReader.MostSeconds = 600 -- for one song
RollReader.MostRollSeconds = 1800 -- for the whole roll
RollReader.MostPictures = 60 -- for one song
RollReader.MostSongs = 20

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

local function color(model)
	local value = text(model, "PaperColor", 10)
	return if value == "green" or value == "white" then value else "tan"
end

local function ids(list, most)
	local found = {}
	for id in string.gmatch(list, "%d+") do
		if #id < 6 or #id > 16 or #found >= most then return {} end
		table.insert(found, tonumber(id))
	end
	return found
end

-- One song. from holds its attributes and its Notes; speed is the paper speed of the whole roll.
local function song(from, speed)
	local notes = from:FindFirstChild("Notes")
	if not notes or not notes:IsA("StringValue") or notes.Value == "" then return nil, "This roll has no notes." end
	if #notes.Value > RollReader.MostLetters then return nil, "This roll is too long." end
	local length = number(from, "Length", 0.1, RollReader.MostSeconds)
	if not length or not speed then return nil, "The roll's length or paper speed is wrong." end

	local label = {}
	for line in string.gmatch(text(from, "Label", 1000), "[^\n]+") do
		if #label < 12 then table.insert(label, line) end
	end
	local title = text(from, "Title", 100)
	return {
		Title = if title ~= "" then title else "Untitled roll",
		Composer = text(from, "Composer", 100),
		ArrangedBy = text(from, "ArrangedBy", 100),
		Length = length,
		Leader = number(from, "Leader", 0, length) or 0,
		Label = label,
		PaperColor = color(from),
		Data = notes.Value,
		Roll = {
			Images = ids(text(from, "DecalIds", 2000), RollReader.MostPictures), -- decal or image ids
			WidthStuds = 7 / 12,
			TileStuds = number(from, "PictureStuds", 0.01, 100),
			StudsPerSecond = speed,
		},
	}
end

-- A roll with one song: returns the song in the same shape as a Song script, or nil and the reason.
-- Check Data with SongCheck after this.
function RollReader.Read(model)
	if model:GetAttribute("RollFormat") == 2 then return nil, "This roll has more than one song. Use ReadAll." end
	if model:GetAttribute("RollFormat") ~= 1 then return nil, "This roll was made for another version of the organ." end
	return song(model, number(model, "PaperSpeed", 0.001, 10))
end

-- Any roll: returns { Title, PaperColor, Length, Songs = { song, ... } } with the songs in playing order, or nil and the reason.
-- Every song also has Start: how many seconds of paper come before it on the roll.
function RollReader.ReadAll(model)
	local format, songs = model:GetAttribute("RollFormat"), {}
	if format == 1 then
		local one, why = RollReader.Read(model)
		if not one then return nil, why end
		songs[1] = one
	elseif format == 2 then
		local folder = model:FindFirstChild("Songs")
		local speed = number(model, "PaperSpeed", 0.001, 10)
		while folder and #songs <= RollReader.MostSongs do
			local from = folder:FindFirstChild(string.format("Song%02d", #songs + 1))
			if not from then break end
			local one, why = song(from, speed)
			if not one then return nil, why end
			table.insert(songs, one)
		end
		if #songs == 0 then return nil, "This roll has no songs." end
		if #songs > RollReader.MostSongs then return nil, "This roll has too many songs." end
	else
		return nil, "This roll was made for another version of the organ."
	end
	local length = 0
	for _, one in songs do
		one.Start = length
		length += one.Length
	end
	if length > RollReader.MostRollSeconds + 1 then return nil, "This roll is longer than 30 minutes." end
	local title = text(model, "Title", 100)
	return { Title = if title ~= "" then title else songs[1].Title, PaperColor = color(model), Length = length, Songs = songs }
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
