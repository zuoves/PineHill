--[[
  Pine Hill Resorts: clock-in machine (functionality only, no UI)
  Put this Script in ServerScriptService.

  Setup:
  1. Game Settings → Security → turn ON "Allow HTTP Requests".
  2. Name the clock-in button part (or model) "ClockInMachine" in Workspace.
     A ClickDetector is added automatically if it doesn't have one.
  3. Paste the same secret you saved as CLOCKIN_SECRET in Supabase below.

  For the UI designer:
  After every click, this script fires the RemoteEvent
  ReplicatedStorage.ClockInResult to the player who clicked, with:
      status  -- "clocked_in", "already", "no_operation", "not_on_roster" or "error"
      message -- a ready-to-show sentence, e.g. "Clocked in! [S-2] zuoves"
      name    -- their roster name (or nil)
  Example LocalScript:
      game.ReplicatedStorage:WaitForChild("ClockInResult").OnClientEvent:Connect(function(status, message, name)
          print(status, message)
      end)
]]

local CLOCKIN_SECRET = "PASTE-THE-SECRET-HERE"
local MACHINE_NAME = "ClockInMachine"

local FUNCTION_URL = "https://cxizvzswqbbdslozprbl.supabase.co/functions/v1/clock-in"
local PUBLISHABLE_KEY = "sb_publishable_ZYtCUTJsFRLruWSRXMltzA_e8ocjSQx"
local COOLDOWN_SECONDS = 5

local HttpService = game:GetService("HttpService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local resultEvent = ReplicatedStorage:FindFirstChild("ClockInResult")
if not resultEvent then
	resultEvent = Instance.new("RemoteEvent")
	resultEvent.Name = "ClockInResult"
	resultEvent.Parent = ReplicatedStorage
end

local MESSAGES = {
	clocked_in = "Clocked in! %s",
	already = "Already clocked in, %s",
	no_operation = "No operation today.",
	not_on_roster = "You're not on the staff roster. Ask a supervisor.",
	error = "Clock-in is unavailable right now. Tell a supervisor.",
}

local lastClick = {}

local function reply(player, status, name)
	local message = string.format(MESSAGES[status] or MESSAGES.error, name or player.Name)
	print(("[ClockIn] %s: %s"):format(player.Name, message))
	resultEvent:FireClient(player, status, message, name)
end

local function clockIn(player)
	local now = os.clock()
	if lastClick[player.UserId] and now - lastClick[player.UserId] < COOLDOWN_SECONDS then return end
	lastClick[player.UserId] = now

	local ok, response = pcall(function()
		return HttpService:RequestAsync({
			Url = FUNCTION_URL,
			Method = "POST",
			Headers = {
				["Content-Type"] = "application/json",
				["apikey"] = PUBLISHABLE_KEY,
				["x-clockin-secret"] = CLOCKIN_SECRET,
			},
			Body = HttpService:JSONEncode({ userId = player.UserId, username = player.Name }),
		})
	end)
	if not ok then
		warn("[ClockIn] Request failed: " .. tostring(response))
		reply(player, "error")
		return
	end

	local decoded = nil
	pcall(function() decoded = HttpService:JSONDecode(response.Body) end)
	if not response.Success or not decoded or not decoded.status then
		warn("[ClockIn] Error " .. tostring(response.StatusCode) .. ": " .. tostring(response.Body))
		reply(player, "error")
		return
	end

	local name = decoded.name and ((decoded.tag and ("[" .. decoded.tag .. "] ") or "") .. decoded.name) or nil
	reply(player, decoded.status, name)
end

local function hookUp(machine)
	local detector = machine:FindFirstChildWhichIsA("ClickDetector", true)
	if not detector then
		local part = machine:IsA("BasePart") and machine or machine:FindFirstChildWhichIsA("BasePart", true)
		if not part then
			warn("[ClockIn] " .. MACHINE_NAME .. " has no parts to click.")
			return
		end
		detector = Instance.new("ClickDetector")
		detector.MaxActivationDistance = 12
		detector.Parent = part
	end
	detector.MouseClick:Connect(clockIn)
end

Players.PlayerRemoving:Connect(function(player)
	lastClick[player.UserId] = nil
end)

local machine = workspace:WaitForChild(MACHINE_NAME, 30)
if machine then
	hookUp(machine)
else
	warn("[ClockIn] Couldn't find a part or model named " .. MACHINE_NAME .. " in Workspace.")
end
