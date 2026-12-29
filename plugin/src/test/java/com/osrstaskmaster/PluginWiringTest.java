package com.osrstaskmaster;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertSame;

import com.google.gson.Gson;
import com.google.inject.Guice;
import com.google.inject.Injector;
import com.google.inject.Stage;
import com.google.inject.name.Names;
import java.lang.reflect.Proxy;
import java.util.concurrent.ScheduledExecutorService;
import net.runelite.api.Client;
import net.runelite.client.callback.ClientThread;
import net.runelite.client.chat.ChatMessageManager;
import net.runelite.client.config.ConfigManager;
import net.runelite.client.game.ItemManager;
import net.runelite.client.game.SkillIconManager;
import net.runelite.client.game.SpriteManager;
import net.runelite.client.ui.ClientToolbar;
import net.runelite.client.ui.overlay.OverlayManager;
import okhttp3.OkHttpClient;
import org.junit.Test;

/**
 * Every class the plugin injects can be wired: each @Inject field has something to satisfy it. The
 * RuneLite services are stand-ins that are never created (Stage.TOOL checks the wiring without
 * building any instance), so a missing binding or a cycle between our own classes fails here
 * instead of when RuneLite starts the plugin.
 */
public class PluginWiringTest
{
	@Test
	public void theWholePluginCanBeWired()
	{
		Injector injector = Guice.createInjector(Stage.TOOL, binder ->
		{
			binder.bindConstant().annotatedWith(Names.named("developerMode")).to(false);
			for (Class<?> external : new Class<?>[]{
				Client.class, ClientThread.class, ClientToolbar.class, ItemManager.class, OverlayManager.class,
				ChatMessageManager.class, ScheduledExecutorService.class, OkHttpClient.class, Gson.class,
				ConfigManager.class, SkillIconManager.class, SpriteManager.class, TaskMasterConfig.class})
			{
				bindStandIn(binder, external);
			}
		});
		for (Class<?> ours : new Class<?>[]{
			TaskMasterPlugin.class, UploadService.class, AccountActions.class, ServerFollowUp.class, ProfileExport.class,
			ProfileReader.class, CompletionAlerts.class, CollectionLog.class, SlayerRewards.class,
			UploadSettings.class, UploadKeyStore.class, ProfileFiles.class, UploadApi.class, PanelIcons.class, SupplyTracker.class, LeagueTrophies.class})
		{
			assertNotNull(ours.getSimpleName(), injector.getBinding(ours));
		}
	}

	/**
	 * The plugin registers the pop-up overlay with RuneLite while CompletionAlerts queues pop-ups
	 * into it: two instances would mean pop-ups never show.
	 */
	@Test
	public void theCompletionOverlayIsShared()
	{
		Injector injector = Guice.createInjector(binder -> binder.bind(Client.class).toInstance(
			(Client) Proxy.newProxyInstance(Client.class.getClassLoader(), new Class<?>[]{Client.class}, (p, m, a) -> null)));
		assertSame(injector.getInstance(CompletionOverlay.class), injector.getInstance(CompletionOverlay.class));
	}

	@SuppressWarnings("unchecked")
	private static <T> void bindStandIn(com.google.inject.Binder binder, Class<?> type)
	{
		binder.bind((Class<T>) type).toProvider(() -> null);
	}
}
