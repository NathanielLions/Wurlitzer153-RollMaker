// The Roblox side: the Luau scripts that read a song string and work the organ, and the file that carries them.
(function (root) {
'use strict';

const PLAYER = `\
-- OrganPlayer: decodes a Wurlitzer 153 song string and plays it in time.
-- String: "ms since the last event,numbers|..."  +hole = the hole opens, -hole = it closes.
-- Holes: 1 shutters + cellos + counter flutes on, 2 bells on, 3 open flutes + flageolets + celestes on,
-- 4 all of those off, 6 snare, 7-9 trombones, 10-12 bass, 13-21 accompaniment, 22-37 melody,
-- 38-52 counter-melody, 53 bass drum + cymbal, 54 rewind.

local OrganPlayer = {}
OrganPlayer.__index = OrganPlayer

-- A stop drops this many seconds after hole 4 opens, unless its hole is punched again first.
local CANCEL_DELAY = 0.2

-- Rank name, first hole, last hole, stop hole it needs (0 = always on)
local RANKS = {
	{ "Trombone", 7, 9, 0 }, { "Bass8", 10, 12, 0 }, { "Bass4", 10, 12, 0 }, { "Bass2", 10, 12, 0 },
	{ "AccompFlute", 13, 21, 0 }, { "AccompViolin", 13, 21, 0 }, { "AccompCeleste", 13, 21, 3 },
	{ "MelodyViolin", 22, 37, 0 }, { "MelodyFlute", 22, 37, 0 }, { "OpenFlute", 22, 37, 3 },
	{ "Flageolet", 22, 37, 3 }, { "Bells", 22, 37, 2 },
	{ "Trumpet", 38, 52, 0 }, { "Cello", 38, 52, 1 }, { "CounterFlute", 38, 52, 1 },
	{ "Snare", 6, 6, 0 }, { "BassDrum", 53, 53, 0 },
}

-- Turns the string into a list of { time in seconds, hole, opens }.
function OrganPlayer.Decode(data: string): { { any } }
	local events = {}
	local ms = 0
	for chunk in string.gmatch(data, "[^|]+") do
		local first = true
		for word in string.gmatch(chunk, "[^,]+") do
			local n = tonumber(word)
			if not n then
				error("Bad number in song string: " .. word)
			end
			if first then
				ms += n
				first = false
			else
				table.insert(events, { ms / 1000, math.abs(n), n > 0 })
			end
		end
	end
	return events
end

-- song = { Title, Length, Data }.
-- Set any of these functions on the player before you call Play:
--   HoleChanged(hole, isOpen)          every hole in the paper
--   PipeChanged(rank, hole, isOn)      every pipe that starts or stops, with the stops worked out
--   StopChanged(stopHole, isOn)        stop 1, 2 or 3
--   Finished()
function OrganPlayer.new(song: any): any
	local self: any = setmetatable({}, OrganPlayer)
	self.Song = song
	self.Events = OrganPlayer.Decode(song.Data)
	self.Speed = 1
	self.Playing = false
	self:_reset()
	return self
end

function OrganPlayer:_reset()
	self.Time = 0
	self._next = 1
	self._open = {}
	self._stops = { false, false, false }
	self._off = {}
end

function OrganPlayer:_call(name: string, ...)
	local f = self[name]
	if f then
		f(...)
	end
end

function OrganPlayer:_setStop(stop: number, on: boolean)
	if self._stops[stop] == on then
		return
	end
	self._stops[stop] = on
	self:_call("StopChanged", stop, on)
	-- Pipes on notes that are being held start or stop with the slide.
	for _, r in RANKS do
		if r[4] == stop then
			for hole = r[2] :: number, r[3] :: number do
				if self._open[hole] then
					self:_call("PipeChanged", r[1], hole, on)
				end
			end
		end
	end
end

function OrganPlayer:_dropStops(time: number)
	for stop = 1, 3 do
		if self._off[stop] and self._off[stop] <= time then
			self._off[stop] = nil
			self:_setStop(stop, false)
		end
	end
end

function OrganPlayer:_hole(time: number, hole: number, open: boolean)
	self._open[hole] = open or nil
	self:_call("HoleChanged", hole, open)
	if open and hole <= 3 then
		self._off[hole] = nil
		self:_setStop(hole, true)
	elseif open and hole == 4 then
		for stop = 1, 3 do
			if self._stops[stop] and not self._off[stop] then
				self._off[stop] = time + CANCEL_DELAY
			end
		end
	end
	for _, r in RANKS do
		if hole >= r[2] and hole <= r[3] and (r[4] == 0 or self._stops[r[4]]) then
			self:_call("PipeChanged", r[1], hole, open)
		end
	end
end

-- Moves the song to this time in seconds. Play does this for you.
function OrganPlayer:Step(time: number)
	local events = self.Events
	while self._next <= #events and events[self._next][1] <= time do
		local e = events[self._next]
		self._next += 1
		self:_dropStops(e[1])
		self:_hole(e[1], e[2], e[3])
	end
	self:_dropStops(time)
	self.Time = time
end

function OrganPlayer:Play()
	if self.Playing then
		return
	end
	self.Playing = true
	self._connection = game:GetService("RunService").Heartbeat:Connect(function(dt)
		self:Step(self.Time + dt * self.Speed)
		if self._next > #self.Events and self.Time > self.Song.Length then
			self:Stop()
			self:_call("Finished")
		end
	end)
end

function OrganPlayer:Pause()
	self.Playing = false
	if self._connection then
		self._connection:Disconnect()
		self._connection = nil
	end
end

-- Stops, closes everything that is still open and goes back to the start.
function OrganPlayer:Stop()
	self:Pause()
	for hole = 1, 54 do
		if self._open[hole] then
			self:_hole(self.Time, hole, false)
		end
	end
	for stop = 1, 3 do
		self:_setStop(stop, false)
	end
	self:_reset()
end

return OrganPlayer
`;

const ROLL = `\
-- RollDisplay: shows the paper roll pictures moving down over one face of a part.
-- Upload the pictures, then put their image ids, in order, in the song's Roll.Images list.

local RollDisplay = {}
RollDisplay.__index = RollDisplay

-- part: the piece of paper you can see. face: which side shows it. bar: where the tracker bar is, 0 = top, 1 = bottom.
function RollDisplay.new(part: BasePart, face: Enum.NormalId, roll: any, bar: number?): any
	local self: any = setmetatable({}, RollDisplay)
	local sideways = face == Enum.NormalId.Top or face == Enum.NormalId.Bottom
	self.Height = if sideways then part.Size.Z else part.Size.Y
	local width = if face == Enum.NormalId.Left or face == Enum.NormalId.Right then part.Size.Z else part.Size.X
	-- The pictures keep their shape on any width of paper.
	local scale = width / roll.WidthStuds
	self.Tile = roll.TileStuds * scale
	self.Speed = roll.StudsPerSecond * scale
	self.Bar = (bar or 0.5) * self.Height

	local gui = Instance.new("SurfaceGui")
	gui.Name = "PaperRoll"
	gui.Face = face
	gui.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud
	gui.PixelsPerStud = math.clamp(1024 / width, 50, 1000)
	gui.ClipsDescendants = true
	gui.LightInfluence = 1
	gui.Parent = part
	self.Gui = gui
	self.Images = {}
	for i, id in roll.Images do
		local label = Instance.new("ImageLabel")
		label.Name = "Paper" .. i
		label.Image = if type(id) == "number" then "rbxassetid://" .. id else id
		label.BackgroundTransparency = 1
		label.BorderSizePixel = 0
		label.Size = UDim2.fromScale(1, self.Tile / self.Height)
		label.Parent = gui
		self.Images[i] = label
	end
	self:Set(0)
	return self
end

-- time = seconds since the start of the song (OrganPlayer.Time).
function RollDisplay:Set(time: number)
	local run = time * self.Speed
	for i, label in self.Images do
		-- The start of the song is at the bottom of picture 1. Later pictures sit above it.
		local top = self.Bar + run - i * self.Tile
		label.Visible = top < self.Height and top + self.Tile > 0
		label.Position = UDim2.fromScale(0, top / self.Height)
	end
end

return RollDisplay
`;

const SCRIPT = `-- Plays the song on the organ in Workspace. Works with the "Wurlitzer 153" model, whose parts carry
-- Hole, Rank and Action attributes. Put a Sound inside a pipe's model and it plays with that pipe.
local RunService = game:GetService("RunService")
local OrganPlayer = require(script.Parent.OrganPlayer)
local RollDisplay = require(script.Parent.RollDisplay)
local song = require(script.Parent.Song)

local organ = workspace:WaitForChild("Wurlitzer 153")

local pipes, movers = {}, {}
for _, item in organ:GetDescendants() do
	local hole = item:GetAttribute("Hole")
	if hole and item:GetAttribute("Rank") then
		local key = item:GetAttribute("Rank") .. hole
		pipes[key] = pipes[key] or {}
		for _, child in item:GetDescendants() do
			if child:IsA("Sound") then
				table.insert(pipes[key], child)
			end
		end
	elseif hole and item:GetAttribute("Action") then
		-- Remember where each moving part sits when off and when on.
		local mover = { bell = string.sub(item:GetAttribute("Action"), 1, 5) == "Bell_", parts = {} }
		local shownOn = item:GetAttribute("ShownOn")
		for _, part in item:GetDescendants() do
			if part:IsA("BasePart") then
				local move, turn = part:GetAttribute("OtherMove"), part:GetAttribute("OtherTurn")
				local size, hide = part:GetAttribute("OtherSize"), part:GetAttribute("HiddenWhenOn")
				if move or turn or size or hide then
					local other = part.CFrame * CFrame.new(move or Vector3.zero)
					if turn and turn.Magnitude > 0 then
						other *= CFrame.fromAxisAngle(turn.Unit, turn.Magnitude)
					end
					local here, there = { part.CFrame, part.Size }, { other, size or part.Size }
					local flip = shownOn or part:GetAttribute("ShownOn")
					table.insert(mover.parts, {
						part = part, hide = hide, shown = part.Transparency,
						off = if flip then there else here, on = if flip then here else there,
					})
				end
			end
		end
		movers[hole] = movers[hole] or {}
		table.insert(movers[hole], mover)
	end
end

local function move(hole, on, bells)
	for _, mover in movers[hole] or {} do
		if mover.bell == bells then
			for _, p in mover.parts do
				local pose = if on then p.on else p.off
				p.part.CFrame = pose[1]
				p.part.Size = pose[2]
				if p.hide then
					p.part.Transparency = if on then 1 else p.shown
				end
			end
		end
	end
end
for hole in movers do
	move(hole, false, false)
	move(hole, false, true)
end

local player = OrganPlayer.new(song)

player.HoleChanged = function(hole, open)
	if hole > 4 then
		move(hole, open, false)
	end
end
player.StopChanged = function(stop, on)
	move(stop, on, false)
end
player.PipeChanged = function(rank, hole, on)
	if rank == "Bells" then
		move(hole, on, true)
	end
	for _, sound in pipes[rank .. hole] or {} do
		if on then
			sound:Play()
		elseif rank ~= "Bells" then
			sound:Stop()
		end
	end
end

-- To show the paper: name a part "RollPaper", put the picture ids in the Song script, and it moves with the song.
local paper = workspace:FindFirstChild("RollPaper", true)
if paper and #song.Roll.Images > 0 then
	local display = RollDisplay.new(paper, Enum.NormalId.Front, song.Roll)
	RunService.Heartbeat:Connect(function()
		display:Set(player.Time)
	end)
end

task.wait(3)
player:Play()
`;

const lstr = s => '"' + String(s).replace(/[\\"]/g, '\\$&').replace(/[\r\n]+/g, ' ') + '"';

// Roblox refuses text over 199,999 characters in one script, so a very long song is cut into parts.
const LIMIT = 190000;
function songModules(title, seconds, data, roll) {
  const pieces = [];
  let rest = data;
  while (rest.length > LIMIT) { const cut = rest.lastIndexOf('|', LIMIT) + 1; pieces.push(rest.slice(0, cut)); rest = rest.slice(cut); }
  pieces.push(rest);
  const n = x => String(+x.toFixed(5));
  const body = d => `-- ${String(title).replace(/[\r\n]+/g, ' ')}, for the Wurlitzer 153. Made with the 153 roll maker.
return {
	Title = ${lstr(title)},
	Length = ${n(seconds)},
	Roll = {
		-- Put the image ids of the roll pictures here, in order: 123456789, 123456790, ...
		Images = {},
		WidthStuds = ${n(roll.widthStuds)},
		TileStuds = ${n(roll.tileStuds)},
		StudsPerSecond = ${n(roll.studsPerSecond)},
	},
	Data = ${d},
}
`;
  if (pieces.length === 1) return [{ name: 'Song', source: body('"' + data + '"'), kids: [] }];
  return [{ name: 'Song', source: body(pieces.map((_, i) => `require(script.Part${i + 1})`).join(' .. ')), kids: pieces.map((p, i) => ({ name: 'Part' + (i + 1), source: 'return "' + p + '"\n', kids: [] })) }];
}

function rbxmx(folderName, song) {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
  let ref = 0;
  const item = (cls, name, source, kids) => `<Item class="${cls}" referent="R${ref++}"><Properties><string name="Name">${esc(name)}</string>${source === null ? '' : `<ProtectedString name="Source">${esc(source)}</ProtectedString>`}</Properties>${kids.join('')}</Item>`;
  const mod = m => item('ModuleScript', m.name, m.source, m.kids.map(mod));
  return '<roblox version="4">' + item('Folder', folderName, null,
    [item('ModuleScript', 'OrganPlayer', PLAYER, []), item('ModuleScript', 'RollDisplay', ROLL, []), ...song.map(mod), item('Script', 'PlaySong', SCRIPT, [])]) + '</roblox>';
}

const api = { PLAYER, ROLL, SCRIPT, songModules, rbxmx, LIMIT };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Luau = api;
})(typeof self !== 'undefined' ? self : this);
