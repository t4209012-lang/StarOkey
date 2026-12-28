using System.Collections.Concurrent;
using Microsoft.AspNetCore.SignalR;

namespace StarOkey.Hubs
{
    public class OkeyHub : Hub
    {
        private static readonly ConcurrentDictionary<string, string> Users =
            new(StringComparer.OrdinalIgnoreCase);

        public Task RegisterUser(string username)
        {
            if (!string.IsNullOrWhiteSpace(username))
                Users[username.Trim()] = Context.ConnectionId;

            return Task.CompletedTask;
        }

        public async Task SearchAndAddFriend(string targetUsername)
        {
            var name = targetUsername?.Trim() ?? string.Empty;
            var exists = !string.IsNullOrEmpty(name) && Users.ContainsKey(name);

            await Clients.Caller.SendAsync(
                "FriendSearchResult",
                name,
                exists,
                exists ? string.Empty : "اللاعب مو موجود"
            );
        }

        public async Task SendInvite(
            string fromUser,
            string toUser,
            string[]? invitedUsers = null,
            string? matchId = null)
        {
            if (TryGetConnectionId(toUser, out var connId))
            {
                await Clients.Client(connId).SendAsync("ReceiveInvite", fromUser, invitedUsers, matchId);
                await Clients.Caller.SendAsync("InviteStatus", toUser, true, $"تم إرسال الدعوة إلى {toUser}");
            }
            else
            {
                await Clients.Caller.SendAsync("InviteStatus", toUser, false, "اللاعب غير متصل حالياً");
            }
        }

        public async Task RespondInvite(
            string fromUser,
            string responder,
            bool accepted,
            string? matchId = null,
            string[]? participants = null,
            object? deckPayload = null)
        {
            if (!TryGetConnectionId(fromUser, out var hostConnId))
                return;

            await Clients.Client(hostConnId).SendAsync(
                "InviteStatus",
                responder,
                accepted,
                accepted ? $"{responder} قبل الدعوة" : $"{responder} رفض الدعوة"
            );

            if (!accepted)
                return;

            var activeMatchId = string.IsNullOrWhiteSpace(matchId)
                ? Guid.NewGuid().ToString("N")
                : matchId.Trim();

            var roster = (participants is { Length: > 0 } ? participants : new[] { fromUser, responder })
                .Where(u => !string.IsNullOrWhiteSpace(u))
                .Select(u => u.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();

            var targets = GetConnectionIds(roster);
            if (targets.Count > 0)
                await Clients.Clients(targets).SendAsync("MatchStarted", activeMatchId, roster, deckPayload);
        }

        public async Task StartDirectMatch(string matchId, string[] participants, object deckPayload)
        {
            var activeMatchId = string.IsNullOrWhiteSpace(matchId)
                ? Guid.NewGuid().ToString("N")
                : matchId.Trim();

            var roster = (participants ?? Array.Empty<string>())
                .Where(u => !string.IsNullOrWhiteSpace(u))
                .Select(u => u.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();

            var targets = GetConnectionIds(roster);
            if (targets.Count > 0)
                await Clients.Clients(targets).SendAsync("MatchStarted", activeMatchId, roster, deckPayload);
        }

        public async Task SendChat(string fromUser, string toUser, string text)
        {
            if (string.IsNullOrWhiteSpace(text))
                return;

            if (TryGetConnectionId(toUser, out var connId))
                await Clients.Client(connId).SendAsync("ChatReceived", fromUser?.Trim() ?? "لاعب", text.Trim());
        }

        public async Task BroadcastTileAction(string matchId, object payload)
        {
            await Clients.Others.SendAsync("TileActionReceived", payload);
        }

        public override Task OnDisconnectedAsync(Exception? exception)
        {
            var staleKeys = Users
                .Where(x => x.Value == Context.ConnectionId)
                .Select(x => x.Key)
                .ToList();

            foreach (var key in staleKeys)
                Users.TryRemove(key, out _);

            return base.OnDisconnectedAsync(exception);
        }

        private static bool TryGetConnectionId(string? username, out string connectionId)
        {
            connectionId = string.Empty;
            if (string.IsNullOrWhiteSpace(username))
                return false;

            if (Users.TryGetValue(username.Trim(), out var directId))
            {
                connectionId = directId;
                return true;
            }

            return false;
        }

        private static List<string> GetConnectionIds(IEnumerable<string> usernames)
        {
            var ids = new List<string>();
            foreach (var user in usernames)
            {
                if (TryGetConnectionId(user, out var connId) && !ids.Contains(connId))
                    ids.Add(connId);
            }

            return ids;
        }
    }
}