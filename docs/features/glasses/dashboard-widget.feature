@glasses @tasks @widget
Feature: The task widget on the Dashboard

  A task list can sit on the glasses Dashboard as a card, next to the built-in widgets. Which list
  is picked in the phone's settings: the Inbox (the same tasks as Tasks → Inbox, oldest first) or
  Today (the same tasks as Tasks → Today). It refreshes on its own every few minutes while the
  Even app is running on the phone. Each task starts with an open circle, like the glasses' own
  Reminders list. The card is for glancing: tapping it does nothing.

  The scenarios below show the Inbox unless they say otherwise.

  Background:
    Given I added the Ultimate Brain widget to my Dashboard

  Scenario: The card lists the inbox
    Given my inbox has these tasks, oldest first:
      | task          |
      | Buy milk      |
      | Call the bank |
    When I look at the Dashboard
    Then the widget shows:
      """
      INBOX (2)

      ○ Buy milk
      ○ Call the bank
      """

  Scenario: Expanding the card shows the same list, wider
    Given my inbox has the task "Book dentist appointment"
    When I expand the widget
    Then the widget shows "INBOX (1)" and "○ Book dentist appointment"

  Scenario: An empty inbox
    Given my inbox is empty
    When I look at the Dashboard
    Then the widget shows:
      """
      INBOX (0)

      Inbox is empty
      """

  Scenario: More tasks than fit
    Given my inbox has 9 tasks
    When I look at the Dashboard
    Then the widget shows the 6 oldest tasks, each starting with "○"
    And the last line says "+3 more", with no circle

  Scenario: A very large inbox
    Given my inbox has more than 100 tasks
    When I look at the Dashboard
    Then the title says "INBOX (100+)"
    And the last line says "+94+ more"

  Scenario: A long task name
    Given my inbox has a task whose name is wider than the card
    When I look at the Dashboard
    Then that task takes one line, cut off at the edge of the card

  Scenario: Not connected yet
    Given I have not opened Ultimate Brain on my phone since installing or updating it
    When I look at the Dashboard
    Then the widget shows:
      """
      INBOX

      Open Ultimate Brain to connect
      """

  Scenario: Connecting happens by opening the app
    Given the widget says "Open Ultimate Brain to connect"
    When I open Ultimate Brain on my phone with my Notion settings already saved
    Then the widget starts showing my inbox

  Scenario: Changing settings moves the widget too
    Given the widget shows my inbox
    When I save different Notion settings on the phone
    Then the widget shows the inbox of the new Tasks database

  Scenario: A failed refresh keeps the last list
    Given the widget shows my inbox
    When a refresh fails
    Then the widget keeps showing the list it had

  Scenario: Filing a task takes it off the widget
    Given the widget shows "Buy milk"
    When I file "Buy milk" under a project
    Then after the next refresh the widget no longer shows "Buy milk"

  Rule: Choosing what the card shows

    Scenario: The Inbox until I pick something else
      Given I have never picked a list for the widget
      When I look at the Dashboard
      Then the widget shows my inbox

    Scenario: Today's tasks
      Given I picked "Today" for the widget in settings
      And these tasks are due today:
        | task           |
        | Pay rent       |
        | Call the plumber |
      When I look at the Dashboard
      Then the widget shows:
        """
        TODAY (2)

        ○ Pay rent
        ○ Call the plumber
        """

    Scenario: Today leaves out overdue tasks, like the Today screen
      Given I picked "Today" for the widget in settings
      And "File taxes" was due yesterday and is not done
      When I look at the Dashboard
      Then the widget does not show "File taxes"

    Scenario: Nothing due today
      Given I picked "Today" for the widget in settings
      And nothing is due today
      When I look at the Dashboard
      Then the widget shows:
        """
        TODAY (0)

        Nothing due today
        """

    Scenario: Switching lists
      Given the widget shows my inbox
      When I pick "Today" for the widget in settings and tap "Save"
      Then within a few minutes the widget shows today's tasks
