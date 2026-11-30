package com.osrstaskmaster;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.google.inject.Guice;
import com.google.inject.name.Names;
import javax.inject.Inject;
import javax.inject.Named;
import org.junit.Test;

/**
 * The test switches (Local-TaskMaster Testing.bat's upload address) are only read in developer mode. The
 * plugin gets that flag the way RuneLite binds it (RuneLiteModule: bindConstant().annotatedWith(
 * Names.named("developerMode"))), through the javax.inject @Named the plugin uses.
 */
public class DeveloperModeTest
{
	static class Holder
	{
		@Inject @Named("developerMode") boolean developerMode;
	}

	private static boolean injected(boolean value)
	{
		return Guice.createInjector(b -> b.bindConstant().annotatedWith(Names.named("developerMode")).to(value))
			.getInstance(Holder.class).developerMode;
	}

	@Test
	public void theDeveloperModeFlagReachesThePlugin()
	{
		assertTrue(injected(true));
		assertFalse(injected(false));
	}
}
