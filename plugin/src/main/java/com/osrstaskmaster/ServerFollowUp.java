package com.osrstaskmaster;

import java.io.IOException;
import java.util.Map;
import java.util.function.LongSupplier;
import javax.inject.Inject;
import javax.inject.Singleton;
import net.runelite.client.callback.ClientThread;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * The two things that must reach the upload service even if it can't be reached right now. What is
 * still to do is kept with the account ({@link UploadKeyStore}), so it also survives a restart.
 *
 * <ul>
 * <li><b>Automatic upload is off.</b> The service takes the public page down and deletes the bank
 * counts; the player stays on the hiscores unless Join the hiscores is off too. Told once per account
 * and setting, also for a player who switched it off with a version that didn't say so.</li>
 * <li><b>A link reset whose answer was lost.</b> The new key is stored before it is sent. Until the
 * service has answered, nothing is uploaded, because the plugin can't know which key it goes by.
 * Asking for the same reset again settles it: done now, or "nothing under the old key", which means
 * the first one went through.</li>
 * </ul>
 *
 * Client thread, except replies.
 */
@Singleton
class ServerFollowUp
{
	private static final long CHECK_EVERY_MS = 10_000L;
	private static final long RETRY_MS = 5 * 60_000L;

	@Inject private ClientThread clientThread;
	@Inject private OkHttpClient httpClient;
	@Inject private TaskMasterConfig config;
	@Inject private UploadSettings settings;
	@Inject private UploadKeyStore keys;
	@Inject private UploadApi api;
	@Inject private UploadService upload;

	private UploadView panel;
	/** The time in milliseconds; the tests move it. */
	LongSupplier clock = System::currentTimeMillis;
	private volatile long nextTry;
	/** The player knows the service can't be reached: not said again at every try. */
	private volatile boolean failureShown;

	void bind(UploadView panel)
	{
		this.panel = panel;
	}

	/** A setting changed, or another account logged in: look now instead of at the next try. */
	void now()
	{
		nextTry = 0;
		failureShown = false;
		tick();
	}

	/** Every game tick: does nothing unless something is due. */
	void tick()
	{
		if (clock.getAsLong() < nextTry || upload.busy())
		{
			return;
		}
		nextTry = clock.getAsLong() + CHECK_EVERY_MS;
		String profileKey = keys.profileKey();
		String key = keys.stored(profileKey);
		if (key == null)
		{
			return;
		}
		String newKey = keys.pending(profileKey);
		if (newKey != null)
		{
			sendReset(profileKey, key, newKey, false);
		}
		else if (!settings.autoUpload())
		{
			boolean hiscore = config.hiscore();
			// The server is part of it: a test run's service is not the live one.
			String about = settings.serverUrl() + "|" + UploadKeys.deriveId(key) + "|";
			String told = keys.offTold(profileKey);
			if (!(about + hiscore).equals(told))
			{
				sendOff(profileKey, key, hiscore, about + hiscore, told != null && told.startsWith(about));
			}
		}
	}

	/** Reset my links: keep the new key as pending, then ask the service to move everything to it. */
	void startReset(String profileKey, String oldKey)
	{
		String newKey = UploadKeyStore.newKey();
		keys.setPending(profileKey, newKey);
		sendReset(profileKey, oldKey, newKey, true);
	}

	/** {@code first}: the player just asked, so a refusal is final; later ones only settle what the first did. */
	private void sendReset(String profileKey, String oldKey, String newKey, boolean first)
	{
		Request request;
		try
		{
			request = api.rotate(oldKey, newKey);
		}
		catch (IllegalArgumentException ex)
		{
			if (first)
			{
				keys.setPending(profileKey, null);
			}
			panel.setStatus("The upload server address isn't valid.", false);
			return;
		}
		upload.lock();
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				unsettled(RETRY_MS);
				upload.unlock();
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				boolean done = false;
				try (Response r = response)
				{
					int code = r.code();
					// 404: nothing under the old key. Either nothing was ever uploaded, or an earlier
					// try went through; the new key is right both times. 409: the new key is in use,
					// which only an earlier try can have done.
					if (r.isSuccessful() || code == 404 || code == 409)
					{
						// Kept before uploads can start again, so none goes out under the old key.
						keys.set(profileKey, newKey);
						keys.setPending(profileKey, null);
						failureShown = false;
						done = true;
						panel.setStatus("Your links were reset. Old links no longer work; use Open website and Copy share link for the new ones.", true);
					}
					else if (first && code < 500)
					{
						keys.setPending(profileKey, null);
						panel.setStatus("The server couldn't reset your links (error " + code + "). Nothing was changed.", false);
					}
					else
					{
						unsettled(waitMs(r));
					}
				}
				finally
				{
					upload.unlock();
				}
				if (done)
				{
					clientThread.invokeLater(upload::fetchPicks);
				}
			}
		});
	}

	private void unsettled(long waitMs)
	{
		failed(waitMs, "The upload server hasn't confirmed your new links yet. It's asked again on its own while you're logged in; uploads wait until then, and your old links may stop working.");
	}

	/** {@code toldBefore}: the service knows uploads are off, and only Join the hiscores has changed since. */
	private void sendOff(String profileKey, String key, boolean hiscore, String record, boolean toldBefore)
	{
		Request request;
		try
		{
			request = api.switchedOff(key, hiscore);
		}
		catch (IllegalArgumentException ex)
		{
			return;
		}
		upload.lock(); // switched on again meanwhile: that upload goes after this
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				offFailed(RETRY_MS);
				upload.unlock();
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				try (Response r = response)
				{
					Map<?, ?> reply = r.isSuccessful() && r.body() != null ? api.parse(r.body().string()) : null;
					// A service from before this request existed answers 404: ask again later.
					if (reply == null || !(reply.get("found") instanceof Boolean))
					{
						offFailed(waitMs(r));
						return;
					}
					keys.setOffTold(profileKey, record);
					failureShown = false;
					if (Boolean.TRUE.equals(reply.get("found")) && !settings.autoUpload())
					{
						String text = offText(Boolean.TRUE.equals(reply.get("listed")), hiscore, toldBefore);
						if (text != null)
						{
							panel.setStatus(text, true);
						}
					}
				}
				catch (IOException ex)
				{
					offFailed(RETRY_MS);
				}
				finally
				{
					upload.unlock();
				}
			}
		});
	}

	private static String offText(boolean listed, boolean hiscore, boolean toldBefore)
	{
		if (toldBefore)
		{
			return hiscore ? null : "Your name is off the hiscores. Your points are kept in case you join again.";
		}
		return "Automatic upload is off. Your public page is down and your bank counts are deleted. "
			+ (listed ? "You stay on the hiscores, without a link to your profile. " : "")
			+ "Private links still work. Delete my uploaded data removes the rest.";
	}

	private void offFailed(long waitMs)
	{
		failed(waitMs, "Couldn't tell the upload server that you switched this off, so your name or public page may still show. It's tried again on its own while you're logged in.");
	}

	private void failed(long waitMs, String text)
	{
		nextTry = clock.getAsLong() + waitMs;
		if (!failureShown)
		{
			failureShown = true;
			panel.setStatus(text, false);
		}
	}

	private static long waitMs(Response r)
	{
		String header = r.header("Retry-After");
		return header == null ? RETRY_MS : Math.max(60, UploadWire.retryAfterSeconds(header)) * 1000L;
	}
}
