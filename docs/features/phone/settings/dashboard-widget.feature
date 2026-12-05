@phone @settings @widget
Feature: Choosing the Dashboard widget's list

  The Ultimate Brain card on the glasses Dashboard shows one list at a time. Which one is chosen
  here, below voice input, and saved with Save like everything else in the form. The choice stays
  on the phone; it is not part of the Notion settings sent with every request.

  Background:
    Given the settings form is open

  Scenario: Inbox until I choose otherwise
    Given I have never chosen a list for the widget
    Then "Inbox" is selected under "Dashboard widget"

  Scenario: The choices
    Then I can choose between "Inbox" and "Today"

  Scenario: The choice sticks
    When I choose "Today"
    And I tap "Save"
    And I close and reopen settings
    Then "Today" is still selected

  Scenario: Backing out discards an unsaved choice
    Given the widget is set to "Inbox"
    When I choose "Today"
    And I tap the back button
    And I reopen settings
    Then "Inbox" is still selected
