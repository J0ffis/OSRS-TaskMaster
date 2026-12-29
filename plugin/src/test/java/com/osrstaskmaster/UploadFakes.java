package com.osrstaskmaster;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.lang.reflect.Field;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import net.runelite.api.Client;
import net.runelite.api.GameState;
import net.runelite.client.callback.ClientThread;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * Stand-ins for what the upload and account code talks to, so UploadServiceTest and
 * AccountActionsTest run the real classes without RuneLite, Swing or a network: a recording
 * panel, a client thread and executor that wait to be run, a server that answers as told, and
 * stores that keep upload keys in a map.
 */
final class UploadFakes
{
	static final String KEY = "TestKey_0123456789-abcdefghijklmnopqrstuvwxyz";
	static final String PROFILE_KEY = "rsprofile.test";
	static final long ACCOUNT = 4242L;

	private UploadFakes()
	{
	}

	/** Set a private (injected) field, wherever in the class hierarchy it is. */
	static void inject(Object target, String field, Object value)
	{
		for (Class<?> c = target.getClass(); c != null; c = c.getSuperclass())
		{
			try
			{
				Field f = c.getDeclaredField(field);
				f.setAccessible(true);
				f.set(target, value);
				return;
			}
			catch (NoSuchFieldException e)
			{
				// look further up
			}
			catch (IllegalAccessException e)
			{
				throw new IllegalStateException(e);
			}
		}
		throw new IllegalArgumentException(target.getClass() + " has no field " + field);
	}

	/** Wait (up to five seconds) for something that happens on another thread. */
	static void await(Supplier<Boolean> condition)
	{
		long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
		while (!condition.get())
		{
			if (System.nanoTime() > end)
			{
				throw new AssertionError("timed out waiting");
			}
			try
			{
				Thread.sleep(5);
			}
			catch (InterruptedException e)
			{
				throw new IllegalStateException(e);
			}
		}
	}

	/** Records everything the panel is told. */
	static final class View implements UploadView
	{
		final List<String> statuses = Collections.synchronizedList(new ArrayList<>());
		final List<Boolean> statusOk = Collections.synchronizedList(new ArrayList<>());
		final List<Long> picksAt = Collections.synchronizedList(new ArrayList<>());
		final List<String> goals = Collections.synchronizedList(new ArrayList<>());
		final List<String> uploadModes = Collections.synchronizedList(new ArrayList<>());

		@Override
		public void setStatus(String text, boolean ok)
		{
			statuses.add(text);
			statusOk.add(ok);
		}

		@Override
		public void setPicks(Picks picks, long at)
		{
			picksAt.add(at);
		}

		@Override
		public void goalAdded(String pickId)
		{
			goals.add(pickId);
		}

		@Override
		public void setUploadEnabled(boolean on, boolean hasKey)
		{
			uploadModes.add(on + "/" + hasKey);
		}

		volatile int resetOffers;

		@Override
		public void offerReset()
		{
			resetOffers++;
		}

		final List<String> hiscores = Collections.synchronizedList(new ArrayList<>());

		@Override
		public void setHiscore(boolean joined, String line)
		{
			hiscores.add(joined + "/" + line);
		}

		String last()
		{
			synchronized (statuses)
			{
				return statuses.isEmpty() ? null : statuses.get(statuses.size() - 1);
			}
		}

		boolean said(String part)
		{
			synchronized (statuses)
			{
				for (String s : statuses)
				{
					if (s.contains(part))
					{
						return true;
					}
				}
				return false;
			}
		}
	}

	/** The client thread: work waits in a queue until the test runs it. */
	static final class Thread2 extends ClientThread
	{
		final List<Runnable> queue = Collections.synchronizedList(new ArrayList<>());

		@Override
		public void invokeLater(Runnable r)
		{
			queue.add(r);
		}

		@Override
		public void invoke(Runnable r)
		{
			queue.add(r);
		}

		@Override
		public void invokeLater(BooleanSupplier r)
		{
			queue.add(r::getAsBoolean);
		}

		/** Run what is queued, and what that queues, until nothing is left. */
		void runAll()
		{
			for (int guard = 0; guard < 100; guard++)
			{
				List<Runnable> now;
				synchronized (queue)
				{
					now = new ArrayList<>(queue);
					queue.clear();
				}
				if (now.isEmpty())
				{
					return;
				}
				now.forEach(Runnable::run);
			}
			throw new AssertionError("the client thread never went quiet");
		}
	}

	/** A scheduled task the code under test asked for. */
	static final class Scheduled
	{
		final Runnable task;
		final long delay;
		final TimeUnit unit;

		Scheduled(Runnable task, long delay, TimeUnit unit)
		{
			this.task = task;
			this.delay = delay;
			this.unit = unit;
		}
	}

	/** An executor that runs {@code execute} on the spot and only notes what is scheduled for later. */
	static ScheduledExecutorService executor(List<Scheduled> scheduled)
	{
		return (ScheduledExecutorService) Proxy.newProxyInstance(UploadFakes.class.getClassLoader(),
			new Class<?>[]{ScheduledExecutorService.class}, (p, m, a) ->
			{
				if (m.getName().equals("execute"))
				{
					((Runnable) a[0]).run();
					return null;
				}
				if (m.getName().equals("schedule"))
				{
					scheduled.add(new Scheduled((Runnable) a[0], (Long) a[1], (TimeUnit) a[2]));
					return null;
				}
				throw new UnsupportedOperationException(m.getName());
			});
	}

	/** The game client: logged in, with the account hash {@link #ACCOUNT}. */
	static Client client(GameState[] state)
	{
		return (Client) Proxy.newProxyInstance(UploadFakes.class.getClassLoader(), new Class<?>[]{Client.class}, (p, m, a) ->
		{
			switch (m.getName())
			{
				case "getGameState":
					return state[0];
				case "getAccountHash":
					return ACCOUNT;
				default:
					return m.getReturnType().isPrimitive() ? defaultOf(m.getReturnType()) : null;
			}
		});
	}

	private static Object defaultOf(Class<?> type)
	{
		if (type == boolean.class)
		{
			return false;
		}
		if (type == long.class)
		{
			return 0L;
		}
		if (type == int.class)
		{
			return 0;
		}
		if (type == double.class)
		{
			return 0d;
		}
		return null;
	}

	/** The plugin's settings: Automatic sync on, no wait between syncs, a private profile. */
	static TaskMasterConfig config(boolean publicProfile, int[] minMinutes, boolean[] autoSync, boolean[] hiscore)
	{
		return (TaskMasterConfig) Proxy.newProxyInstance(UploadFakes.class.getClassLoader(), new Class<?>[]{TaskMasterConfig.class}, (p, m, a) ->
		{
			switch (m.getName())
			{
				case "autoSync":
					return autoSync[0];
				case "hiscore":
					return hiscore[0];
				case "minMinutesBetweenSyncs":
					return minMinutes[0];
				case "publicProfile":
					return publicProfile;
				default:
					return m.getReturnType().isPrimitive() ? defaultOf(m.getReturnType()) : null;
			}
		});
	}

	/** What the upload service answers, and what it was asked. */
	static final class Server
	{
		final List<Request> requests = Collections.synchronizedList(new ArrayList<>());
		final List<String> bodies = Collections.synchronizedList(new ArrayList<>());
		/** Chooses the reply for a request; null means "can't reach the server". */
		volatile java.util.function.Function<Request, Reply> answer = r -> new Reply(200, "{}", null);
		/** When set, replies wait for this (a request left unanswered while the test does something else). */
		volatile CountDownLatch gate;

		OkHttpClient client()
		{
			return new OkHttpClient.Builder().addInterceptor(chain ->
			{
				Request req = chain.request();
				okio.Buffer sink = new okio.Buffer();
				if (req.body() != null)
				{
					req.body().writeTo(sink);
				}
				// Its body first, together: a test that waits for the request reads the body straight after.
				synchronized (requests)
				{
					bodies.add(sink.readUtf8());
					requests.add(req);
				}
				CountDownLatch g = gate;
				if (g != null)
				{
					try
					{
						g.await(5, TimeUnit.SECONDS);
					}
					catch (InterruptedException e)
					{
						throw new IOException(e);
					}
				}
				Reply reply = answer.apply(req);
				if (reply == null)
				{
					throw new IOException("no route to host");
				}
				Response.Builder b = new Response.Builder().request(req).protocol(Protocol.HTTP_1_1).code(reply.code)
					.message("test").body(ResponseBody.create(MediaType.parse("application/json"), reply.body));
				if (reply.retryAfter != null)
				{
					b.header("Retry-After", reply.retryAfter);
				}
				return b.build();
			}).build();
		}

		int count()
		{
			return requests.size();
		}

		Request request(int i)
		{
			return requests.get(i);
		}
	}

	static final class Reply
	{
		final int code;
		final String body;
		final String retryAfter;

		Reply(int code, String body, String retryAfter)
		{
			this.code = code;
			this.body = body;
			this.retryAfter = retryAfter;
		}
	}

	/** Settings with Automatic upload as the test sets it. */
	static final class Settings extends UploadSettings
	{
		final boolean[] hiscore;

		Settings(boolean[] hiscore)
		{
			this.hiscore = hiscore;
		}

		volatile boolean auto = true;
		/** Developer mode: the Sync button exists. */
		volatile boolean manualSync = true;

		@Override
		boolean manualSyncAllowed()
		{
			return manualSync;
		}

		volatile String server = "http://upload.test";
		volatile boolean endedTestUpload;
		volatile boolean switchedOff;

		@Override
		String serverUrl()
		{
			return server;
		}

		@Override
		String websiteUrl()
		{
			return "https://site.test/";
		}

		@Override
		boolean autoUpload()
		{
			return auto;
		}

		@Override
		void endTestUpload()
		{
			endedTestUpload = true;
		}

		@Override
		void switchOffAutoUpload()
		{
			switchedOff = true;
			auto = false;
		}

		@Override
		void switchOffHiscore()
		{
			hiscore[0] = false;
		}
	}

	/** Upload keys kept in a map, per RuneLite profile key. */
	static final class Keys extends UploadKeyStore
	{
		final Map<String, String> byProfile = new HashMap<>();
		/** The logged-in account's key; null when it has none yet. */
		volatile String current;
		volatile String profileKey = PROFILE_KEY;

		Keys(String current)
		{
			this.current = current;
			byProfile.put(PROFILE_KEY, current);
		}

		@Override
		String profileKey()
		{
			return profileKey;
		}

		@Override
		String get(boolean create)
		{
			if (current == null && create)
			{
				current = UploadKeyStore.newKey();
				byProfile.put(profileKey, current);
			}
			return current;
		}

		@Override
		String stored(String pk)
		{
			return byProfile.get(pk);
		}

		/** What else is kept with an account: "pending|" and "told|" and its profile key. */
		final Map<String, String> notes = new java.util.concurrent.ConcurrentHashMap<>();

		@Override
		String pending(String pk)
		{
			return notes.get("pending|" + pk);
		}

		@Override
		void setPending(String pk, String key)
		{
			note("pending|" + pk, key);
		}

		@Override
		String offTold(String pk)
		{
			return notes.get("told|" + pk);
		}

		@Override
		void setOffTold(String pk, String told)
		{
			note("told|" + pk, told);
		}

		private void note(String name, String value)
		{
			if (value == null)
			{
				notes.remove(name);
			}
			else
			{
				notes.put(name, value);
			}
		}

		@Override
		synchronized void set(String pk, String key)
		{
			if (key == null)
			{
				byProfile.remove(pk);
			}
			else
			{
				byProfile.put(pk, key);
			}
			if (PROFILE_KEY.equals(pk))
			{
				current = key;
			}
		}
	}

	/** The profile the game would give: a name and little else. */
	static final class Reader extends ProfileReader
	{
		volatile Map<String, Object> snap = profile("Tester");

		@Override
		Map<String, Object> snapshot()
		{
			return snap;
		}

		@Override
		String notReadyText()
		{
			return "Still loading your progress. Try again in a few seconds.";
		}

		void settle()
		{
			settle.gameState(GameState.LOGGED_IN);
			for (int i = 0; i < LoginSettle.SETTLE_TICKS; i++)
			{
				settle.tick();
			}
		}
	}

	static Map<String, Object> profile(String name)
	{
		Map<String, Object> player = new LinkedHashMap<>();
		player.put("name", name);
		Map<String, Object> snap = new LinkedHashMap<>();
		snap.put("schema", 1);
		snap.put("player", player);
		snap.put("skills", new LinkedHashMap<>());
		return snap;
	}

	/** Remembers what would be written to the profile file. */
	static final class Files extends ProfileFiles
	{
		final List<String> written = Collections.synchronizedList(new ArrayList<>());

		@Override
		void write(String json, String name)
		{
			written.add(name + ":" + json);
		}
	}

	/** Remembers what the completion alerts were told. */
	static final class Alerts extends CompletionAlerts
	{
		final List<JsonObject> applied = Collections.synchronizedList(new ArrayList<>());
		volatile int watched;
		volatile int forgotten;
		final List<String> notices = Collections.synchronizedList(new ArrayList<>());

		@Override
		void uploadNotice(String text)
		{
			notices.add(text);
		}

		@Override
		void applyProfile(JsonObject profile)
		{
			applied.add(profile);
		}

		@Override
		void watch(List<Map<String, Object>> goals, List<CompletionTracker.Item> watch)
		{
			watched++;
		}

		@Override
		void forgetGoals()
		{
			forgotten++;
		}
	}

	/** Everything the upload service needs, wired by hand. */
	static final class Rig
	{
		final View view = new View();
		final Thread2 clientThread = new Thread2();
		final List<Scheduled> scheduled = new ArrayList<>();
		final GameState[] state = {GameState.LOGGED_IN};
		final int[] minMinutes = {0};
		final boolean[] autoSync = {true};
		/** The Join the hiscores setting. */
		final boolean[] hiscore = {false};
		final TaskMasterConfig config;
		final Server server = new Server();
		final Settings settings = new Settings(hiscore);
		final Keys keys = new Keys(KEY);
		final Reader reader = new Reader();
		final Files files = new Files();
		final Alerts alerts = new Alerts();
		final Gson gson = new Gson();
		final UploadApi api = new UploadApi();
		final UploadService upload = new UploadService();
		final ServerFollowUp followUp = new ServerFollowUp();
		/** Added to the follow-up's clock. */
		volatile long later;
		final AccountActions actions;
		final List<String> browsed = Collections.synchronizedList(new ArrayList<>());
		final List<String> copied = Collections.synchronizedList(new ArrayList<>());
		volatile boolean clipboardBusy;

		Rig()
		{
			this(false);
		}

		Rig(boolean publicProfile)
		{
			inject(api, "settings", settings);
			inject(api, "gson", gson);
			inject(upload, "client", client(state));
			inject(upload, "clientThread", clientThread);
			inject(upload, "httpClient", server.client());
			inject(upload, "gson", gson);
			inject(upload, "executor", executor(scheduled));
			config = config(publicProfile, minMinutes, autoSync, hiscore);
			inject(upload, "config", config);
			inject(upload, "settings", settings);
			inject(upload, "keys", keys);
			inject(upload, "api", api);
			inject(upload, "reader", reader);
			inject(upload, "files", files);
			inject(upload, "alerts", alerts);
			upload.bind(view);
			actions = new AccountActions()
			{
				@Override
				void browse(String url)
				{
					browsed.add(url);
				}

				@Override
				void copyToClipboard(String text)
				{
					if (clipboardBusy)
					{
						throw new IllegalStateException("clipboard is busy");
					}
					copied.add(text);
				}
			};
			inject(actions, "clientThread", clientThread);
			inject(actions, "httpClient", server.client());
			inject(actions, "config", config);
			inject(actions, "settings", settings);
			inject(actions, "keys", keys);
			inject(actions, "api", api);
			inject(actions, "upload", upload);
			inject(actions, "followUp", followUp);
			actions.bind(view);
			inject(followUp, "clientThread", clientThread);
			inject(followUp, "httpClient", server.client());
			inject(followUp, "config", config);
			inject(followUp, "settings", settings);
			inject(followUp, "keys", keys);
			inject(followUp, "api", api);
			inject(followUp, "upload", upload);
			followUp.clock = () -> System.currentTimeMillis() + later;
			followUp.bind(view);
			reader.settle();
		}

		/** A setting changes, through the plugin's own handler, as RuneLite reports it. */
		void configChanged(String key)
		{
			TaskMasterPlugin plugin = new TaskMasterPlugin();
			inject(plugin, "clientThread", clientThread);
			inject(plugin, "settings", settings);
			inject(plugin, "upload", upload);
			inject(plugin, "accountActions", actions);
			inject(plugin, "followUp", followUp);
			inject(plugin, "supplies", new SupplyTracker()
			{
				@Override
				boolean active()
				{
					return true;
				}
			});
			net.runelite.client.events.ConfigChanged e = new net.runelite.client.events.ConfigChanged();
			e.setGroup(TaskMasterConfig.GROUP);
			e.setKey(key);
			plugin.onConfigChanged(e);
		}

		void setHiscore(boolean on)
		{
			hiscore[0] = on;
			configChanged("hiscore");
		}
	}
}
