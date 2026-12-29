--[[Today, 
        I made FNF(Friday Night) script.
		It still cannot handle combine nodes, like insane modes that have mixed notes.
		Credits:Breezipsettings
]]
local core_players = game:GetService("Players")
local core_run = game:GetService("RunService")
local core_vinput = game:GetService("VirtualInputManager")

local global_env = (getgenv and getgenv()) or _G
if type(global_env.__HeadlessFFBot) == "table" and type(global_env.__HeadlessFFBot.Unload) == "function" then
	pcall(function()
		global_env.__HeadlessFFBot:Unload()
	end)
end

local active_player = core_players.LocalPlayer
local core_gui = active_player:WaitForChild("PlayerGui")

local bot_state = {
	active = true,
	connections = {},
	tracked_notes = {},
	cached_window = nil,
	lane_states = {},
	detected_side = nil
}
global_env.__HeadlessFFBot = bot_state

function bot_state:Unload()
	self.active = false
	for _, conn in ipairs(self.connections) do
		if typeof(conn) == "RBXScriptConnection" then
			pcall(function() conn:Disconnect() end)
		end
	end
	table.clear(self.connections)
	table.clear(self.tracked_notes)
	table.clear(self.lane_states)
	if global_env.__HeadlessFFBot == self then
		global_env.__HeadlessFFBot = nil
	end
end

local function wipe_connections()
	for _, conn in ipairs(bot_state.connections) do
		if typeof(conn) == "RBXScriptConnection" then
			pcall(function() conn:Disconnect() end)
		end
	end
	table.clear(bot_state.connections)
	table.clear(bot_state.tracked_notes)
	table.clear(bot_state.lane_states)
end

local scriptable_input_supported = pcall(function()
	local test_binding = Instance.new("InputBinding")
	test_binding.Type = Enum.InputBindingType.Scriptable
	test_binding:Destroy()
end)

local function locate_lane_keycode(action_instance)
	if not action_instance then return nil end
	for _, descendant in ipairs(action_instance:GetChildren()) do
		if descendant:IsA("InputBinding") then
			local found_code = descendant.KeyCode
			if found_code and found_code ~= Enum.KeyCode.Unknown then
				return found_code
			end
		end
	end
	return nil
end

local script_binding_cache = setmetatable({}, {__mode = "k"})

local function fetch_script_binding(action_instance)
	if not action_instance then return nil end
	local cached_binding = script_binding_cache[action_instance]
	if cached_binding and cached_binding.Parent == action_instance then
		return cached_binding
	end
	local new_binding = Instance.new("InputBinding")
	new_binding.Name = "AccurateAutomationBinding"
	new_binding.Type = Enum.InputBindingType.Scriptable
	new_binding.Parent = action_instance
	script_binding_cache[action_instance] = new_binding
	return new_binding
end

local function execute_press(action_instance, receptor)
	if scriptable_input_supported then
		local binding = fetch_script_binding(action_instance)
		if binding then
			pcall(function() binding:Fire(true) end)
		end
	elseif core_vinput then
		local kcode = locate_lane_keycode(action_instance)
		if kcode then
			pcall(function() core_vinput:SendKeyEvent(true, kcode, false, game) end)
		end
	end
	-- Mobile touch simulation fallback
	if receptor and receptor:IsA("GuiObject") then
		pcall(function()
			local pos = receptor.AbsolutePosition + (receptor.AbsoluteSize / 2)
			if core_vinput then
				if core_vinput.SendTouchEvent then
					core_vinput:SendTouchEvent(1, pos, Enum.UserInputState.Begin)
				elseif core_vinput.SendTouchInput then
					core_vinput:SendTouchInput(pos.X, pos.Y, Enum.UserInputState.Begin)
				end
			end
		end)
	end
end

local function execute_release(action_instance, receptor)
	if scriptable_input_supported then
		local binding = fetch_script_binding(action_instance)
		if binding then
			pcall(function() binding:Fire(false) end)
		end
	elseif core_vinput then
		local kcode = locate_lane_keycode(action_instance)
		if kcode then
			pcall(function() core_vinput:SendKeyEvent(false, kcode, false, game) end)
		end
	end
	-- Mobile touch simulation fallback
	if receptor and receptor:IsA("GuiObject") then
		pcall(function()
			local pos = receptor.AbsolutePosition + (receptor.AbsoluteSize / 2)
			if core_vinput then
				if core_vinput.SendTouchEvent then
					core_vinput:SendTouchEvent(1, pos, Enum.UserInputState.End)
				elseif core_vinput.SendTouchInput then
					core_vinput:SendTouchInput(pos.X, pos.Y, Enum.UserInputState.End)
				end
			end
		end)
	end
end

local function evaluate_special_note(note_object)
	if not note_object then return false end
	for _, attribute_key in ipairs({"NoteType", "Type", "Name"}) do
		local val = note_object:GetAttribute(attribute_key)
		if val then
			local strVal = string.lower(tostring(val))
			if strVal:find("death") or strVal:find("poison") or strVal:find("ink") or strVal:find("mechanic") or strVal:find("pea") then
				return true
			end
		end
	end
	local objName = string.lower(note_object.Name)
	if objName:find("death") or objName:find("poison") or objName:find("ink") or objName:find("mechanic") then
		return true
	end
	return false
end

local function get_hold_tail(note_object)
	if not note_object then return nil end
	for _, child in ipairs(note_object:GetChildren()) do
		if child:IsA("GuiObject") and (child.ZIndex == 1 or child.Name == "Tail" or child.Name == "Body" or child.Name == "Bar") then
			return child
		end
	end
	local f = note_object:FindFirstChild("Frame")
	if f then
		for _, child in ipairs(f:GetChildren()) do
			if child:IsA("GuiObject") and (child.Name == "Bar" or child.Name == "Tail") then
				return child
			end
		end
	end
	return nil
end

local function is_hold_note(note_object)
	if not note_object then return false end
	local tail = get_hold_tail(note_object)
	if tail then
		return true
	end
	if note_object.AbsoluteSize.Y > note_object.AbsoluteSize.X * 1.5 then
		return true
	end
	return false
end

local function detectPlayerSide(fields_container)
	local map = workspace:FindFirstChild("Map")
	local stages = map and map:FindFirstChild("Stages")
	if stages then
		local marker = stages:FindFirstChild(active_player.Name, true)
		if not marker and active_player.DisplayName ~= active_player.Name then
			marker = stages:FindFirstChild(active_player.DisplayName, true)
		end
		local cur = marker and marker.Parent
		while cur and cur ~= stages do
			local n = cur.Name
			if n:find("Left", 1, true) then return "Left" end
			if n:find("Right", 1, true) then return "Right" end
			cur = cur.Parent
		end
	end
	
	for _, sideName in ipairs({"Left", "Right"}) do
		local side = fields_container:FindFirstChild(sideName)
		if side and side:FindFirstChild("Inner") then
			local inner = side.Inner
			local lane1 = inner:FindFirstChild("Lane1")
			if lane1 and lane1:FindFirstChild("Receptor") then
				return sideName
			end
		end
	end
	return "Left"
end

local function getLocalField(fields_container)
	local targetSideName = detectPlayerSide(fields_container)
	bot_state.detected_side = targetSideName
	local side = fields_container:FindFirstChild(targetSideName)
	if side and side:FindFirstChild("Inner") then
		local inner = side.Inner
		local lane1 = inner:FindFirstChild("Lane1")
		if lane1 and lane1:FindFirstChild("Receptor") then
			return side
		end
	end
	
	for _, sideName in ipairs({"Left", "Right"}) do
		local altSide = fields_container:FindFirstChild(sideName)
		if altSide and altSide:FindFirstChild("Inner") then
			local inner = altSide.Inner
			local lane1 = inner:FindFirstChild("Lane1")
			if lane1 and lane1:FindFirstChild("Receptor") then
				bot_state.detected_side = sideName
				return altSide
			end
		end
	end
	return nil
end

local function bindSong()
	wipe_connections()

	local window_node = core_gui:FindFirstChild("Window")
	local game_frame = window_node and window_node:FindFirstChild("Game")
	local fields_folder = game_frame and game_frame:FindFirstChild("Fields")
	local context_node = core_gui:FindFirstChild("VSRGContext")

	if not (fields_folder and context_node) then return false end

	local localField = getLocalField(fields_folder)
	if not localField then return false end
	local inner = localField:FindFirstChild("Inner")
	if not inner then return false end

	for lane_index = 1, 12 do
		local lane_name = "Lane" .. tostring(lane_index)
		local lane = inner:FindFirstChild(lane_name)
		local action = context_node:FindFirstChild(lane_name)
		if lane and action then
			local notesFolder = lane:FindFirstChild("Notes")
			local receptor = lane:FindFirstChild("Receptor")
			if notesFolder and receptor then
				bot_state.tracked_notes[lane] = {
					receptor = receptor,
					action = action,
					notes = {}
				}
				bot_state.lane_states[lane] = {
					activeHoldEntry = nil,
					holdCount = 0
				}

				table.insert(bot_state.connections, notesFolder.ChildAdded:Connect(function(child)
					if child:IsA("GuiObject") and not evaluate_special_note(child) then
						local isHold = is_hold_note(child)
						table.insert(bot_state.tracked_notes[lane].notes, {
							obj = child,
							hit = false,
							released = false,
							isHold = isHold
						})
					end
				end))

				for _, child in ipairs(notesFolder:GetChildren()) do
					if child:IsA("GuiObject") and not evaluate_special_note(child) then
						local isHold = is_hold_note(child)
						table.insert(bot_state.tracked_notes[lane].notes, {
							obj = child,
							hit = false,
							released = false,
							isHold = isHold
						})
					end
				end
			end
		end
	end

	bot_state.cached_window = window_node
	return true
end

core_run.Heartbeat:Connect(function()
	if not bot_state.active then return end

	local window_node = core_gui:FindFirstChild("Window")
	if window_node ~= bot_state.cached_window then
		bot_state.cached_window = window_node
		if window_node then
			task.defer(bindSong)
		end
		return
	end

	if not window_node then return end

	for lane, data in pairs(bot_state.tracked_notes) do
		local receptor = data.receptor
		local action = data.action
		local laneState = bot_state.lane_states[lane]
		if receptor and receptor.Parent and action and laneState then
			local receptorPos = receptor.AbsolutePosition
			local notesList = data.notes

			for i = #notesList, 1, -1 do
				local entry = notesList[i]
				local noteObj = entry.obj

				if not noteObj or not noteObj.Parent or not noteObj.Visible or evaluate_special_note(noteObj) then
					if laneState.activeHoldEntry == entry then
						laneState.activeHoldEntry = nil
						laneState.holdCount = math.max(0, laneState.holdCount - 1)
						if laneState.holdCount == 0 then
							execute_release(action, receptor)
						end
					end
					table.remove(notesList, i)
				else
					local notePos = noteObj.AbsolutePosition

					if not entry.hit then
						if notePos.Y >= receptorPos.Y - 20 then
							entry.hit = true
							execute_press(action, receptor)

							if not entry.isHold then
								task.spawn(function()
									task.wait(0.035)
									if laneState.holdCount == 0 then
										execute_release(action, receptor)
									end
								end)
								table.remove(notesList, i)
							else
								if laneState.activeHoldEntry and laneState.activeHoldEntry ~= entry then
									laneState.activeHoldEntry.released = true
								end
								laneState.activeHoldEntry = entry
								laneState.holdCount = laneState.holdCount + 1
							end
						end
					elseif entry.isHold and laneState.activeHoldEntry == entry then
						local tail = get_hold_tail(noteObj)
						if not tail or not tail.Parent or not tail.Visible or (tail.AbsoluteSize.Y <= 0.8 and noteObj.AbsoluteSize.Y <= noteObj.AbsoluteSize.X * 1.3) then
							entry.released = true
							laneState.holdCount = math.max(0, laneState.holdCount - 1)
							if laneState.holdCount == 0 then
								execute_release(action, receptor)
							end
							if laneState.activeHoldEntry == entry then
								laneState.activeHoldEntry = nil
							end
							table.remove(notesList, i)
						end
					end
				end
			end
		end
	end
end)

bindSong()